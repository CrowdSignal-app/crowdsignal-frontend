import type { ValidatedSubmission } from "../validation";
import type { SubmissionCreatedResult } from "./service";
import {
  parseSubmissionErrorBody,
  SubmissionApiError,
  type EvidenceView,
  type LiveSubmissionWithEvidence,
} from "./shared";

async function readApiBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new SubmissionApiError(
      response.status,
      "invalid_response",
      "Server returned an unreadable response.",
    );
  }
}

function ensureOk(response: Response, body: unknown): void {
  if (!response.ok) throw parseSubmissionErrorBody(response.status, body);
}

export async function submitEvidence(input: {
  token: string;
  requestId: string;
  fields: ValidatedSubmission;
}): Promise<SubmissionCreatedResult> {
  const form = new FormData();
  form.set("request_id", input.requestId);
  form.set("answer", input.fields.answer);
  form.set("explanation", input.fields.explanation);
  form.set("additional_note", input.fields.additional_note ?? "");
  form.set("location_shared", input.fields.location_shared ? "true" : "false");
  form.set(
    "latitude",
    input.fields.latitude === null ? "" : String(input.fields.latitude),
  );
  form.set(
    "longitude",
    input.fields.longitude === null ? "" : String(input.fields.longitude),
  );
  form.set("client_captured_at", input.fields.client_captured_at ?? "");
  if (input.fields.file) form.set("photo", input.fields.file);

  const response = await fetch("/api/submissions", {
    method: "POST",
    headers: { Authorization: `Bearer ${input.token}` },
    body: form,
    cache: "no-store",
  });
  const body = await readApiBody(response);
  ensureOk(response, body);
  return body as SubmissionCreatedResult;
}

export async function fetchLiveRequestSubmissions(
  token: string,
  requestId: string,
): Promise<LiveSubmissionWithEvidence[]> {
  const response = await fetch(
    `/api/requests/${encodeURIComponent(requestId)}/submissions`,
    {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    },
  );
  const body = await readApiBody(response);
  ensureOk(response, body);
  const submissions = (body as { submissions?: unknown }).submissions;
  return Array.isArray(submissions)
    ? (submissions as LiveSubmissionWithEvidence[])
    : [];
}

export async function fetchLiveSubmissionEvidence(
  token: string,
  submissionId: string,
): Promise<EvidenceView | null> {
  const response = await fetch(
    `/api/submissions/${encodeURIComponent(submissionId)}/evidence`,
    {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    },
  );
  const body = await readApiBody(response);
  ensureOk(response, body);
  const evidence = (body as { evidence?: unknown }).evidence;
  return evidence && typeof evidence === "object"
    ? (evidence as EvidenceView)
    : null;
}
