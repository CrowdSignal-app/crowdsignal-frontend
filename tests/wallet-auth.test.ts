import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  createWalletChallenge,
  decodeSignature,
  extractRequestDomain,
  formatChallengeMessage,
  isValidDomain,
  isValidWalletAddress,
  verifyDetachedSignature,
  verifyWalletChallengeSignature,
} from "../lib/wallet/server/challenge";
import {
  signWalletSession,
  verifyWalletSession,
} from "../lib/wallet/server/session";
import {
  CHALLENGE_TTL_SECONDS,
  SESSION_TTL_SECONDS,
  WALLET_JWT_AUDIENCE,
  WALLET_JWT_ISSUER,
} from "../lib/wallet/constants";
import { mapWalletError, WalletError } from "../lib/wallet/errors";

const SECRET = "test-only-jwt-secret-with-at-least-32-characters";
const NOW = 1_800_000_000;

describe("wallet challenge format & validation", () => {
  it("matches backend M4 challenge byte-for-byte", () => {
    const kp = Keypair.random();
    const expiresAt = new Date((NOW + 300) * 1000).toISOString();
    const expected = [
      "CrowdSignal wallet ownership challenge",
      "Domain: localhost:3000",
      `Wallet: ${kp.publicKey()}`,
      "Nonce: abcdef0123456789",
      `Expires at: ${expiresAt}`,
    ].join("\n");
    expect(
      formatChallengeMessage(
        kp.publicKey(),
        "localhost:3000",
        "abcdef0123456789",
        expiresAt,
      ),
    ).toBe(expected);

    const challenge = createWalletChallenge(
      kp.publicKey(),
      "localhost:3000",
      NOW,
    );
    expect(challenge.nonce).toMatch(/^[0-9a-f]{48}$/);
    expect(challenge.expires_at).toBe(expiresAt);
    expect(CHALLENGE_TTL_SECONDS).toBe(300);
    expect(challenge.message.split("\n")).toHaveLength(5);
  });

  it("validates Stellar public keys with checksum verification", () => {
    const kp = Keypair.random();
    const pub = kp.publicKey();
    expect(isValidWalletAddress(pub)).toBe(true);

    const lastChar = pub.at(-1)!;
    const badChecksum = `${pub.slice(0, -1)}${lastChar === "A" ? "B" : "A"}`;
    expect(isValidWalletAddress(badChecksum)).toBe(false);
    expect(isValidWalletAddress(`G${"A".repeat(55)}`)).toBe(false);
    expect(isValidWalletAddress(`S${"A".repeat(55)}`)).toBe(false);
    expect(isValidWalletAddress("GSHORT")).toBe(false);
    expect(isValidWalletAddress("")).toBe(false);
    expect(isValidWalletAddress(null)).toBe(false);
    expect(isValidWalletAddress(undefined)).toBe(false);
    expect(isValidWalletAddress(123)).toBe(false);

    expect(() =>
      createWalletChallenge(badChecksum, "localhost:3000"),
    ).toThrow();
  });

  it("validates domain syntax and extracts domain from Host header", () => {
    expect(isValidDomain("localhost:3000")).toBe(true);
    expect(isValidDomain("127.0.0.1:3000")).toBe(true);
    expect(isValidDomain("crowdsignal.example")).toBe(true);
    expect(isValidDomain("")).toBe(false);
    expect(isValidDomain("evil.com/path")).toBe(false);
    expect(isValidDomain("evil.com?x=1")).toBe(false);
    expect(isValidDomain("evil.com#frag")).toBe(false);
    expect(isValidDomain("evil domain.com")).toBe(false);
    expect(isValidDomain("evil.com\\@good.com")).toBe(false);
    expect(isValidDomain(`${"a".repeat(254)}`)).toBe(false);
    expect(isValidDomain("x".repeat(255))).toBe(false);

    const req = new Request("http://internal:9999/api/auth/wallet/challenge", {
      headers: { Host: "LOCALHOST:3000" },
    });
    expect(extractRequestDomain(req)).toBe("localhost:3000");

    const evilHost = new Request(
      "http://localhost:3000/api/auth/wallet/challenge",
      {
        headers: { Host: "evil.com/path" },
      },
    );
    expect(extractRequestDomain(evilHost)).toBeNull();

    const noHost = new Request(
      "http://127.0.0.1:3000/api/auth/wallet/challenge",
    );
    expect(extractRequestDomain(noHost)).toBe("127.0.0.1:3000");
  });
});

describe("SEP-53 signature verification", () => {
  it("verifies hex, uppercase hex, and base64 SEP-53 signatures", () => {
    const kp = Keypair.random();
    const challenge = createWalletChallenge(
      kp.publicKey(),
      "localhost:3000",
      NOW,
    );
    const sig = kp.signMessage(challenge.message);

    const hex = Buffer.from(sig).toString("hex");
    const upperHex = hex.toUpperCase();
    const base64 = Buffer.from(sig).toString("base64");

    for (const candidate of [hex, upperHex, base64]) {
      const res = verifyWalletChallengeSignature(
        { ...challenge, domain: "localhost:3000" },
        candidate,
        NOW + 10,
      );
      expect(res.ok).toBe(true);
      expect(
        verifyDetachedSignature(kp.publicKey(), challenge.message, candidate),
      ).toBe(true);
    }
    expect(decodeSignature("not-a-valid-signature")).toBeNull();
    expect(decodeSignature("abcd")).toBeNull();
    expect(decodeSignature("")).toBeNull();
  });

  it("accepts Postgres timestamptz formatting (+00:00) after round-trip through DB", () => {
    const kp = Keypair.random();
    const challenge = createWalletChallenge(
      kp.publicKey(),
      "localhost:3000",
      NOW,
    );
    const pgTimestamptz = challenge.expires_at.replace(".000Z", "+00:00");
    expect(pgTimestamptz).not.toBe(challenge.expires_at);
    const sig = kp.signMessage(challenge.message);
    const res = verifyWalletChallengeSignature(
      {
        ...challenge,
        domain: "localhost:3000",
        expires_at: pgTimestamptz,
      },
      Buffer.from(sig).toString("hex"),
      NOW + 1,
    );
    expect(res.ok).toBe(true);
  });

  it("rejects wrong signer, tampered message, wrong domain, nonce mismatch, and expiry", () => {
    const kp = Keypair.random();
    const other = Keypair.random();
    const challenge = createWalletChallenge(
      kp.publicKey(),
      "localhost:3000",
      NOW,
    );

    const wrongSig = Buffer.from(other.signMessage(challenge.message)).toString(
      "hex",
    );
    expect(
      verifyWalletChallengeSignature(
        { ...challenge, domain: "localhost:3000" },
        wrongSig,
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "signature_invalid" });

    const evilDomainSig = Buffer.from(
      kp.signMessage(
        formatChallengeMessage(
          kp.publicKey(),
          "evil.com",
          challenge.nonce,
          challenge.expires_at,
        ),
      ),
    ).toString("hex");
    expect(
      verifyWalletChallengeSignature(
        { ...challenge, domain: "evil.com" },
        evilDomainSig,
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "challenge_invalid" });

    const evilMessageRow = {
      ...challenge,
      domain: "evil.com",
      message: formatChallengeMessage(
        kp.publicKey(),
        "evil.com",
        challenge.nonce,
        challenge.expires_at,
      ),
    };
    const goodDomainSig = Buffer.from(
      kp.signMessage(challenge.message),
    ).toString("hex");
    expect(
      verifyWalletChallengeSignature(evilMessageRow, goodDomainSig, NOW),
    ).toMatchObject({ ok: false, code: "signature_invalid" });

    const tamperedRow = {
      ...challenge,
      domain: "localhost:3000",
      nonce: "f".repeat(48),
    };
    const tamperedSig = Buffer.from(kp.signMessage(challenge.message)).toString(
      "hex",
    );
    expect(
      verifyWalletChallengeSignature(tamperedRow, tamperedSig, NOW + 1),
    ).toMatchObject({ ok: false, code: "challenge_invalid" });

    const futureExpiry = {
      ...challenge,
      domain: "localhost:3000",
      expires_at: new Date(
        (NOW + CHALLENGE_TTL_SECONDS + 3600) * 1000,
      ).toISOString(),
      message: formatChallengeMessage(
        challenge.wallet_address,
        "localhost:3000",
        challenge.nonce,
        new Date((NOW + CHALLENGE_TTL_SECONDS + 3600) * 1000).toISOString(),
      ),
    };
    const futureSig = Buffer.from(
      kp.signMessage(futureExpiry.message),
    ).toString("hex");
    expect(
      verifyWalletChallengeSignature(futureExpiry, futureSig, NOW),
    ).toMatchObject({ ok: false, code: "challenge_invalid" });

    expect(
      verifyWalletChallengeSignature(
        { ...challenge, domain: "localhost:3000" },
        Buffer.from(kp.signMessage(challenge.message)).toString("hex"),
        NOW + CHALLENGE_TTL_SECONDS,
      ),
    ).toMatchObject({ ok: false, code: "challenge_expired" });
  });
});

describe("wallet session JWT signing and verification", () => {
  it("issues a 15-minute HS256 JWT with Supabase Auth-compatible claims", () => {
    const kp = Keypair.random();
    const { token, expiresAt } = signWalletSession(kp.publicKey(), {
      jwtSecret: SECRET,
    });
    expect(expiresAt).toBeDefined();
    expect(SESSION_TTL_SECONDS).toBe(900);

    const claims = verifyWalletSession(token, { jwtSecret: SECRET });
    expect(claims).not.toBeNull();
    expect(claims?.sub).toBe(kp.publicKey());
    expect(claims?.wallet_address).toBe(kp.publicKey());
    expect(claims?.role).toBe("authenticated");
    expect(claims?.iss).toBe(WALLET_JWT_ISSUER);
    expect(claims?.aud).toBe(WALLET_JWT_AUDIENCE);
    expect(claims?.exp).toBeLessThanOrEqual(
      Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    );
  });

  it("rejects wrong secret, wrong issuer, tampered payload, role/sub mismatch, and expiry", () => {
    const kp = Keypair.random();
    const other = Keypair.random();
    const { token } = signWalletSession(kp.publicKey(), { jwtSecret: SECRET });

    expect(verifyWalletSession(token, { jwtSecret: `${SECRET}x` })).toBeNull();
    expect(
      verifyWalletSession(token, {
        jwtSecret: SECRET,
        issuer: "someone-else",
      }),
    ).toBeNull();

    const [, payload, signature] = token.split(".");
    const claims = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    const forged = Buffer.from(
      JSON.stringify({
        ...claims,
        wallet_address: other.publicKey(),
        sub: other.publicKey(),
      }),
    ).toString("base64url");
    expect(
      verifyWalletSession(`${token.split(".")[0]}.${forged}.${signature}`, {
        jwtSecret: SECRET,
      }),
    ).toBeNull();
    expect(verifyWalletSession("", { jwtSecret: SECRET })).toBeNull();

    expect(() =>
      signWalletSession(kp.publicKey(), { jwtSecret: "short" }),
    ).toThrow();
    expect(() =>
      signWalletSession("bad-address", { jwtSecret: SECRET }),
    ).toThrow();
    expect(() =>
      signWalletSession(kp.publicKey(), {
        jwtSecret: SECRET,
        expiresInSeconds: SESSION_TTL_SECONDS + 1,
      }),
    ).toThrow();
  });
});

describe("wallet error mapping", () => {
  it("maps wallet rejection codes and messages to user_rejected", () => {
    expect(
      mapWalletError({ code: -4, message: "User declined access" }).code,
    ).toBe("user_rejected");
    expect(mapWalletError({ message: "User rejected the request" }).code).toBe(
      "user_rejected",
    );
    expect(mapWalletError(new Error("Transaction declined by user")).code).toBe(
      "user_rejected",
    );
  });

  it("maps server codes, network, jwt expiry, and reachability failures", () => {
    expect(
      mapWalletError({ error: { code: "challenge_already_used" } }).code,
    ).toBe("replay");
    expect(
      mapWalletError({
        error: { code: "challenge_expired", message: "Expired" },
      }),
    ).toBeInstanceOf(WalletError);
    expect(mapWalletError({ error: { code: "wrong_network" } }).code).toBe(
      "wrong_network",
    );
    expect(
      mapWalletError({ code: -1, message: "Node environment is not supported" })
        .code,
    ).toBe("wallet_not_installed");
    expect(mapWalletError(new Error("Failed to fetch")).code).toBe(
      "network_unreachable",
    );
    expect(mapWalletError(new Error("JWT expired")).code).toBe(
      "session_expired",
    );
    expect(mapWalletError(new Error("Network passphrase mismatch")).code).toBe(
      "wrong_network",
    );
    expect(mapWalletError(new Error("Something else")).code).toBe("unknown");
    expect(mapWalletError(null).code).toBe("unknown");
  });
});
