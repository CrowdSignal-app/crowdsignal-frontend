import { WalletError } from "@/lib/wallet/errors";
import {
  createWalletChallenge,
  extractRequestDomain,
  isValidWalletAddress,
} from "@/lib/wallet/server/challenge";
import {
  createWalletAuthAdminClient,
  getServerWalletSecrets,
} from "@/lib/wallet/server/supabase-admin";
import {
  CHALLENGE_TTL_SECONDS,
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

  const walletAddress =
    parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>).wallet_address
      : undefined;

  if (!isValidWalletAddress(walletAddress)) {
    return errorJson(
      400,
      "invalid_wallet",
      "wallet_address must be a valid Stellar public key (G...). Never send a secret seed.",
    );
  }

  const domain = extractRequestDomain(request);
  if (!domain) {
    return errorJson(
      400,
      "invalid_domain",
      "Could not determine a valid request domain from the Host header.",
    );
  }

  let challenge;
  try {
    challenge = createWalletChallenge(walletAddress, domain);
  } catch {
    return errorJson(
      400,
      "invalid_challenge",
      "Could not construct challenge.",
    );
  }

  try {
    const secrets = getServerWalletSecrets();
    const admin = createWalletAuthAdminClient(secrets);
    const { error } = await admin.from("wallet_auth_challenges").insert({
      wallet_address: challenge.wallet_address,
      nonce: challenge.nonce,
      message: challenge.message,
      expires_at: challenge.expires_at,
    });

    if (error) {
      console.error("wallet_auth_challenges insert failed:", error.code);
      return errorJson(
        502,
        "rpc_error",
        "Could not persist wallet challenge in Supabase.",
      );
    }
  } catch (err) {
    const mapped =
      err instanceof WalletError
        ? err
        : new WalletError(
            "server_misconfigured",
            "Wallet auth server configuration error.",
          );
    return errorJson(
      mapped.code === "server_misconfigured" ? 503 : 500,
      mapped.code,
      mapped.message,
    );
  }

  return jsonNoStore(
    {
      challenge,
      challenge_ttl_seconds: CHALLENGE_TTL_SECONDS,
      network_passphrase: TESTNET_NETWORK_PASSPHRASE,
    },
    201,
  );
}
