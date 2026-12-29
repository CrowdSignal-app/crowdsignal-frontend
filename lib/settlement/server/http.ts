import "server-only";

import {
  jsonNoStore,
  readAuthenticatedFundingRequest,
} from "../../funding/server/http";
import { SettlementError, type SettlementErrorCode } from "../shared";

const KNOWN_ERROR_CODES: ReadonlySet<string> = new Set<SettlementErrorCode>([
  "invalid_request",
  "invalid_json",
  "payload_too_large",
  "invalid_request_id",
  "invalid_submission_id",
  "invalid_tx_hash",
  "unauthorized",
  "session_expired",
  "forbidden",
  "not_found",
  "contract_not_configured",
  "reconciliation_required",
  "settlement_in_progress",
  "already_settled",
  "expired_unpaid",
  "not_expired",
  "wrong_contributor",
  "tx_hash_conflict",
  "chain_read_failed",
  "prepare_failed",
  "persistence_error",
  "network_unreachable",
  "signing_failed",
  "wrong_network",
]);

export async function readAuthenticatedSettlementRequest(
  request: Request,
): Promise<{
  walletAddress: string;
  contractId: string;
  body: Record<string, unknown>;
} | Response> {
  return readAuthenticatedFundingRequest(request);
}

export function settlementErrorResponse(err: unknown): Response {
  if (err instanceof SettlementError) {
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
  if (
    err &&
    typeof err === "object" &&
    "code" in err &&
    typeof (err as { code?: unknown }).code === "string" &&
    KNOWN_ERROR_CODES.has((err as { code: string }).code)
  ) {
    const candidate = err as {
      code: SettlementErrorCode;
      message?: unknown;
      status?: unknown;
      requestId?: unknown;
    };
    return jsonNoStore(
      {
        error: {
          code: candidate.code,
          message:
            typeof candidate.message === "string" && candidate.message
              ? candidate.message
              : "Settlement request could not be completed.",
          ...(typeof candidate.requestId === "string"
            ? { request_id: candidate.requestId }
            : {}),
        },
      },
      typeof candidate.status === "number" ? candidate.status : 500,
    );
  }
  return jsonNoStore(
    {
      error: {
        code: "invalid_request",
        message:
          err instanceof Error
            ? err.message.slice(0, 280)
            : "Settlement request could not be completed.",
      },
    },
    500,
  );
}
