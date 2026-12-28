import "server-only";

import { randomBytes } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { CHALLENGE_TTL_SECONDS } from "../constants";
import { isValidStellarAddress } from "../../validation";

export interface WalletChallenge {
  wallet_address: string;
  nonce: string;
  message: string;
  expires_at: string;
}

export const DOMAIN_PATTERN = /^[a-z0-9.-]+(:\d+)?$/i;

export function isValidDomain(domain: string): boolean {
  return (
    typeof domain === "string" &&
    domain.length > 0 &&
    domain.length <= 253 &&
    DOMAIN_PATTERN.test(domain)
  );
}

export function extractRequestDomain(request: Request): string | null {
  const hostHeader = request.headers.get("host")?.trim();
  let host = hostHeader || "";
  if (!host) {
    try {
      host = new URL(request.url).host;
    } catch {
      return null;
    }
  }
  const lower = host.toLowerCase();
  return isValidDomain(lower) ? lower : null;
}

export function isValidWalletAddress(address: unknown): address is string {
  if (typeof address !== "string" || !isValidStellarAddress(address)) {
    return false;
  }
  try {
    Keypair.fromPublicKey(address);
    return true;
  } catch {
    return false;
  }
}

export function formatChallengeMessage(
  walletAddress: string,
  domain: string,
  nonce: string,
  expiresAt: string,
): string {
  return [
    "CrowdSignal wallet ownership challenge",
    `Domain: ${domain}`,
    `Wallet: ${walletAddress}`,
    `Nonce: ${nonce}`,
    `Expires at: ${expiresAt}`,
  ].join("\n");
}

export function createWalletChallenge(
  walletAddress: string,
  domain: string,
  nowUnixSeconds: number = Math.floor(Date.now() / 1000),
): WalletChallenge {
  if (!isValidWalletAddress(walletAddress)) {
    throw new Error("invalid wallet address");
  }
  if (!isValidDomain(domain)) {
    throw new Error("invalid domain");
  }
  const nonce = randomBytes(24).toString("hex");
  const expiresUnixSeconds = nowUnixSeconds + CHALLENGE_TTL_SECONDS;
  const expiresAt = new Date(expiresUnixSeconds * 1000).toISOString();
  return {
    wallet_address: walletAddress,
    nonce,
    message: formatChallengeMessage(walletAddress, domain, nonce, expiresAt),
    expires_at: expiresAt,
  };
}

export function decodeSignature(signatureInput: string): Buffer | null {
  const trimmed = signatureInput.trim();
  let signature: Buffer;
  try {
    if (/^[0-9a-fA-F]{128}$/.test(trimmed)) {
      signature = Buffer.from(trimmed, "hex");
    } else if (/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
      signature = Buffer.from(trimmed, "base64");
    } else {
      return null;
    }
  } catch {
    return null;
  }
  return signature.length === 64 ? signature : null;
}

export function verifyDetachedSignature(
  walletAddress: string,
  message: string,
  signatureInput: string,
): boolean {
  if (!isValidWalletAddress(walletAddress)) return false;
  const signature = decodeSignature(signatureInput);
  if (!signature) return false;
  try {
    return Keypair.fromPublicKey(walletAddress).verifyMessage(
      message,
      signature,
    );
  } catch {
    return false;
  }
}

export function verifyWalletChallengeSignature(
  expected: WalletChallenge & { domain: string },
  signatureInput: string,
  nowUnixSeconds: number = Math.floor(Date.now() / 1000),
):
  | { ok: true }
  | {
      ok: false;
      code: "challenge_expired" | "challenge_invalid" | "signature_invalid";
      message: string;
    } {
  if (!isValidDomain(expected.domain)) {
    return {
      ok: false,
      code: "challenge_invalid",
      message: "Request domain is invalid.",
    };
  }
  const expiresMs = Date.parse(expected.expires_at);
  if (!Number.isFinite(expiresMs)) {
    return {
      ok: false,
      code: "challenge_invalid",
      message: "Challenge expiry timestamp is invalid.",
    };
  }
  const canonicalExpiresAt = new Date(expiresMs).toISOString();
  const expectedMessage = formatChallengeMessage(
    expected.wallet_address,
    expected.domain,
    expected.nonce,
    canonicalExpiresAt,
  );
  if (expected.message !== expectedMessage) {
    return {
      ok: false,
      code: "challenge_invalid",
      message:
        "Challenge message does not match this domain, wallet, and nonce.",
    };
  }

  const expiresUnixSeconds = Math.floor(expiresMs / 1000);
  if (!Number.isFinite(expiresUnixSeconds)) {
    return {
      ok: false,
      code: "challenge_invalid",
      message: "Challenge expiry timestamp is invalid.",
    };
  }
  if (expiresUnixSeconds <= nowUnixSeconds) {
    return {
      ok: false,
      code: "challenge_expired",
      message: "Challenge has expired. Request a fresh challenge.",
    };
  }
  if (expiresUnixSeconds - nowUnixSeconds > CHALLENGE_TTL_SECONDS) {
    return {
      ok: false,
      code: "challenge_invalid",
      message: "Challenge expiry window is invalid.",
    };
  }

  if (
    !verifyDetachedSignature(
      expected.wallet_address,
      expected.message,
      signatureInput,
    )
  ) {
    return {
      ok: false,
      code: "signature_invalid",
      message: "Signature does not verify for this wallet address and message.",
    };
  }

  return { ok: true };
}
