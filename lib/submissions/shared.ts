import { isUuid } from "../ids";

export const MAX_SUBMISSION_REQUEST_BYTES = 6 * 1024 * 1024 + 65_536;
export const SIGNED_EVIDENCE_URL_TTL_SECONDS = 60;

export const EVIDENCE_EXTENSION_BY_MIME: Record<
  "image/jpeg" | "image/png" | "image/webp",
  string
> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export interface SubmissionTextInput {
  request_id: string;
  answer: string;
  explanation: string;
  additional_note: string | null;
  location_shared: boolean;
  latitude: number | null;
  longitude: number | null;
  client_captured_at: string | null;
}

export interface EvidenceView {
  id: string;
  mime_type: "image/jpeg" | "image/png" | "image/webp";
  file_size_bytes: number;
  signed_url: string;
}

export interface LiveSubmissionWithEvidence {
  id: string;
  request_id: string;
  contributor_wallet: string;
  answer: string;
  explanation: string;
  additional_note: string | null;
  location_shared: boolean;
  latitude: number | null;
  longitude: number | null;
  client_captured_at: string | null;
  submitted_at: string;
  status: "SUBMITTED" | "SELECTED" | "NOT_SELECTED" | "PAID";
  evidence: EvidenceView | null;
}

export class SubmissionApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "SubmissionApiError";
    this.status = status;
    this.code = code;
  }
}

function formString(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export function parseSubmissionFormFields(
  form: FormData,
):
  | { ok: true; value: SubmissionTextInput }
  | { ok: false; code: string; message: string } {
  const requestId = formString(form, "request_id");
  if (!isUuid(requestId)) {
    return {
      ok: false,
      code: "invalid_request",
      message: "A valid request ID is required.",
    };
  }

  const rawLocationShared = formString(form, "location_shared");
  if (rawLocationShared !== "true" && rawLocationShared !== "false") {
    return {
      ok: false,
      code: "invalid_request",
      message: "Invalid location_shared flag.",
    };
  }
  const locationShared = rawLocationShared === "true";

  const rawLatitude = formString(form, "latitude");
  const rawLongitude = formString(form, "longitude");
  let latitude: number | null = null;
  let longitude: number | null = null;
  if (locationShared) {
    if (rawLatitude === "" || rawLongitude === "") {
      return {
        ok: false,
        code: "invalid_request",
        message: "Shared location requires both latitude and longitude.",
      };
    }
    latitude = Number(rawLatitude);
    longitude = Number(rawLongitude);
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return {
        ok: false,
        code: "invalid_request",
        message: "Shared location coordinates are out of range.",
      };
    }
  }

  const rawCapturedAt = formString(form, "client_captured_at");
  let clientCapturedAt: string | null = null;
  if (locationShared && rawCapturedAt !== "") {
    const ms = Date.parse(rawCapturedAt);
    if (!Number.isFinite(ms)) {
      return {
        ok: false,
        code: "invalid_request",
        message: "Invalid client capture timestamp.",
      };
    }
    clientCapturedAt = new Date(ms).toISOString();
  }

  return {
    ok: true,
    value: {
      request_id: requestId,
      answer: formString(form, "answer"),
      explanation: formString(form, "explanation"),
      additional_note: formString(form, "additional_note") || null,
      location_shared: locationShared,
      latitude,
      longitude,
      client_captured_at: clientCapturedAt,
    },
  };
}

export function parseSubmissionErrorBody(
  status: number,
  body: unknown,
): SubmissionApiError {
  const error =
    body && typeof body === "object" && "error" in body
      ? (body as { error?: unknown }).error
      : null;
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code?: unknown }).code ?? "submission_failed")
      : "submission_failed";
  const message =
    error && typeof error === "object" && "message" in error
      ? String((error as { message?: unknown }).message ?? "Submission failed.")
      : "Submission failed.";
  return new SubmissionApiError(status, code, message);
}
