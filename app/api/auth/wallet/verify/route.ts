import { WalletError } from "@/lib/wallet/errors";
import {
  extractRequestDomain,
  isValidWalletAddress,
  verifyWalletChallengeSignature,
} from "@/lib/wallet/server/challenge";
import { signWalletSession } from "@/lib/wallet/server/session";
import {
  createWalletAuthAdminClient,
  getServerWalletSecrets,
} from "@/lib/wallet/server/supabase-admin";
import {
  SESSION_TTL_SECONDS,
  TESTNET_NETWORK_PASSPHRASE,
} from "@/lib/wallet/constants";

const MAX_BODY_BYTES = 4096;

function jsonNoStore(body: unknown, status: number): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function errorJson(status: number, code: string, message: string): Response {
  return jsonNoStore({ error: { code, message } }, status);
}

export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) {
    return errorJson(413, "payload_too_large", "Request body is too large.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return errorJson(400, "invalid_json", "Request body must be valid JSON.");
  }

  const body =
    parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};

  const walletAddress = body.wallet_address;
  const nonce = typeof body.nonce === "string" ? body.nonce : "";
  const signature = typeof body.signature === "string" ? body.signature : "";
  const networkPassphrase =
    typeof body.network_passphrase === "string" ? body.network_passphrase : "";

  if (!isValidWalletAddress(walletAddress)) {
    return errorJson(
      400,
      "invalid_wallet",
      "wallet_address must be a valid Stellar public key.",
    );
  }
  if (!nonce || nonce.length < 16 || nonce.length > 128 || !signature) {
    return errorJson(
      400,
      "invalid_request",
      "nonce and signature are required.",
    );
  }

  if (networkPassphrase !== TESTNET_NETWORK_PASSPHRASE) {
    return errorJson(
      403,
      "wrong_network",
      "CrowdSignal wallet sessions require Stellar Testnet. Switch Freighter to Testnet and request a fresh challenge.",
    );
  }

  const domain = extractRequestDomain(request);
  if (!domain) {
    return errorJson(
      400,
      "invalid_domain",
      "Could not determine a valid request domain.",
    );
  }

  try {
    const secrets = getServerWalletSecrets();
    const admin = createWalletAuthAdminClient(secrets);

    const { data: row, error: lookupError } = await admin
      .from("wallet_auth_challenges")
      .select("id, wallet_address, nonce, message, expires_at, consumed_at")
      .eq("nonce", nonce)
      .maybeSingle();

    if (lookupError) {
      console.error("wallet_auth_challenges lookup failed:", lookupError.code);
      return errorJson(502, "rpc_error", "Could not read wallet challenge.");
    }
    if (!row || row.wallet_address !== walletAddress) {
      return errorJson(
        401,
        "challenge_not_found",
        "Challenge was not found for this wallet.",
      );
    }

    if (row.consumed_at !== null) {
      return errorJson(
        409,
        "challenge_already_used",
        "This challenge has already been used. Request a fresh challenge.",
      );
    }

    const nowUnixSeconds = Math.floor(Date.now() / 1000);
    const verification = verifyWalletChallengeSignature(
      {
        wallet_address: row.wallet_address,
        nonce: row.nonce,
        message: row.message,
        expires_at: row.expires_at,
        domain,
      },
      signature,
      nowUnixSeconds,
    );

    if (!verification.ok) {
      return errorJson(401, verification.code, verification.message);
    }

    const consumedIso = new Date(nowUnixSeconds * 1000).toISOString();
    const { data: consumedRows, error: consumeError } = await admin
      .from("wallet_auth_challenges")
      .update({ consumed_at: consumedIso })
      .eq("id", row.id)
      .is("consumed_at", null)
      .select("id");

    if (consumeError) {
      console.error(
        "wallet_auth_challenges consume failed:",
        consumeError.code,
      );
      return errorJson(502, "rpc_error", "Could not consume wallet challenge.");
    }
    if (!consumedRows || consumedRows.length !== 1) {
      return errorJson(
        409,
        "challenge_already_used",
        "This challenge has already been used by another request. Request a fresh challenge.",
      );
    }

    const { token, expiresAt } = signWalletSession(walletAddress, {
      jwtSecret: secrets.jwtSecret,
    });

    return jsonNoStore(
      {
        token,
        wallet_address: walletAddress,
        expires_at: expiresAt,
        token_type: "Bearer",
        expires_in: SESSION_TTL_SECONDS,
      },
      200,
    );
  } catch (err) {
    const mapped =
      err instanceof WalletError
        ? err
        : new WalletError("server_misconfigured", "Wallet auth server error.");
    return errorJson(
      mapped.code === "server_misconfigured" ? 503 : 500,
      mapped.code,
      mapped.message,
    );
  }
}
