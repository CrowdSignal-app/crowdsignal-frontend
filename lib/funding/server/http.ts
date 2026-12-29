import "server-only";

import { WalletError } from "../../wallet/errors";
import { verifyWalletSession } from "../../wallet/server/session";
import { getServerWalletSecrets } from "../../wallet/server/supabase-admin";
import {
  FundingError,
  getBearerToken,
  getEscrowContractIdFromEnv,
} from "../shared";

const MAX_BODY_BYTES = 16_384;

export function jsonNoStore(body: unknown, status: number): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function errorJson(
  status: number,
  code: string,
  message: string,
): Response {
  return jsonNoStore({ error: { code, message } }, status);
}

export interface AuthenticatedFundingCall {
  walletAddress: string;
  contractId: string;
  body: Record<string, unknown>;
}

export async function readAuthenticatedFundingRequest(
  request: Request,
): Promise<AuthenticatedFundingCall | Response> {
  const token = getBearerToken(request);
  if (!token) {
    return errorJson(
      401,
      "session_expired",
      "Sign in with your Stellar Testnet wallet session before funding.",
    );
  }

  let secrets: ReturnType<typeof getServerWalletSecrets>;
  try {
    secrets = getServerWalletSecrets();
  } catch (err) {
    const code = err instanceof WalletError ? err.code : "server_misconfigured";
    return errorJson(
      503,
      code,
      "Wallet session verification is not configured.",
    );
  }

  const claims = verifyWalletSession(token, {
    jwtSecret: secrets.jwtSecret,
  });
  if (!claims) {
    return errorJson(
      401,
      "session_expired",
      "Wallet session is missing, invalid, or expired. Verify your wallet again.",
    );
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return errorJson(413, "payload_too_large", "Request body is too large.");
  }

  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) {
    return errorJson(413, "payload_too_large", "Request body is too large.");
  }

  let parsed: unknown;
  try {
    parsed = rawBody.trim().length === 0 ? {} : JSON.parse(rawBody);
  } catch {
    return errorJson(400, "invalid_json", "Request body must be valid JSON.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return errorJson(
      400,
      "invalid_request",
      "Request body must be a JSON object.",
    );
  }

  const contractId = getEscrowContractIdFromEnv();
  if (!contractId) {
    return errorJson(
      503,
      "contract_not_configured",
      "Escrow contract ID is not configured. Set NEXT_PUBLIC_ESCROW_CONTRACT_ID to the Testnet contract address.",
    );
  }

  return {
    walletAddress: claims.wallet_address,
    contractId,
    body: parsed as Record<string, unknown>,
  };
}

export function fundingErrorResponse(err: unknown): Response {
  if (err instanceof FundingError) {
    return jsonNoStore(
      {
        error: {
          code: err.code,
          message: err.message,
          ...(err.requestId ? { request_id: err.requestId } : {}),
        },
      },
      err.status,
    );
  }
  if (err instanceof WalletError) {
    return errorJson(
      err.code === "server_misconfigured" ? 503 : 400,
      err.code,
      err.message,
    );
  }
  return errorJson(
    500,
    "internal_error",
    "Funding request failed unexpectedly. No on-chain confirmation was assumed.",
  );
}
