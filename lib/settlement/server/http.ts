import "server-only";

import {
  jsonNoStore,
  readAuthenticatedFundingRequest,
} from "../../funding/server/http";
import {
  KNOWN_SETTLEMENT_CODES,
  SettlementError,
  type SettlementErrorCode,
} from "../shared";

export async function readAuthenticatedSettlementRequest(
  request: Request,
): Promise<
  | {
      walletAddress: string;
      contractId: string;
      body: Record<string, unknown>;
    }
  | Response
> {
  const auth = await readAuthenticatedFundingRequest(request);
  if (!(auth instanceof Response)) return auth;
  const payload = (await auth.json()) as {
    error?: { code?: unknown; message?: unknown };
  };
  const rawCode = payload.error?.code;
  const code: SettlementErrorCode =
    typeof rawCode === "string" && KNOWN_SETTLEMENT_CODES.has(rawCode)
      ? (rawCode as SettlementErrorCode)
      : "invalid_request";
  const message =
    typeof payload.error?.message === "string" && payload.error.message
      ? payload.error.message.replace(
          /before funding/g,
          "before settling escrow",
        )
      : "Verify your wallet session before settling escrow.";
  throw new SettlementError(auth.status, code, message);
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
    KNOWN_SETTLEMENT_CODES.has((err as { code: string }).code)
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
