import "server-only";

import { WalletError } from "../../wallet/errors";
import { verifyWalletSession } from "../../wallet/server/session";
import { getServerWalletSecrets } from "../../wallet/server/supabase-admin";
import { errorJson, jsonNoStore } from "../../funding/server/http";
import { MAX_SUBMISSION_REQUEST_BYTES, SubmissionApiError } from "../shared";
import { SubmissionServiceError } from "../service";

export interface AuthenticatedSubmissionCall {
  walletAddress: string;
  token: string;
}

export async function authenticateWalletRequest(
  request: Request,
): Promise<AuthenticatedSubmissionCall | Response> {
  const authHeader = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const token = match?.[1]?.trim() ?? "";
  if (!token) {
    return errorJson(
      401,
      "session_expired",
      "Verify your Stellar Testnet wallet before submitting evidence.",
    );
  }

  let jwtSecret: string;
  try {
    jwtSecret = getServerWalletSecrets().jwtSecret;
  } catch (err) {
    const code = err instanceof WalletError ? err.code : "server_misconfigured";
    return errorJson(
      503,
      code,
      "Wallet session verification is not configured on the server.",
    );
  }

  const claims = verifyWalletSession(token, { jwtSecret });
  if (!claims) {
    return errorJson(
      401,
      "session_expired",
      "Wallet session is missing, invalid, or expired. Verify your wallet again.",
    );
  }
  return { walletAddress: claims.wallet_address, token };
}

export async function readSubmissionMultipartRequest(
  request: Request,
): Promise<
  | (AuthenticatedSubmissionCall & { form: FormData; photo: File | null })
  | Response
> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    return errorJson(
      415,
      "invalid_content_type",
      "Evidence submissions must be sent as multipart/form-data.",
    );
  }
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (
    Number.isFinite(contentLength) &&
    contentLength > MAX_SUBMISSION_REQUEST_BYTES
  ) {
    return errorJson(
      413,
      "payload_too_large",
      "Evidence submission is too large.",
    );
  }
  const auth = await authenticateWalletRequest(request);
  if (auth instanceof Response) return auth;

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorJson(
      400,
      "invalid_request",
      "Could not read multipart form data.",
    );
  }
  let totalBytes = 0;
  for (const value of form.values()) {
    if (typeof value === "string") {
      totalBytes += value.length * 2;
    } else {
      totalBytes += value.size;
    }
  }
  if (totalBytes > MAX_SUBMISSION_REQUEST_BYTES) {
    return errorJson(
      413,
      "payload_too_large",
      "Evidence submission is too large.",
    );
  }

  const rawPhoto = form.get("photo");
  const photo = rawPhoto instanceof File && rawPhoto.size > 0 ? rawPhoto : null;
  return { ...auth, form, photo };
}

export function submissionErrorResponse(err: unknown): Response {
  if (err instanceof SubmissionServiceError) {
    return jsonNoStore(
      { error: { code: err.code, message: err.message } },
      err.status,
    );
  }
  if (err instanceof SubmissionApiError) {
    return jsonNoStore(
      { error: { code: err.code, message: err.message } },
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
    "Evidence submission failed unexpectedly. No submission was confirmed.",
  );
}
