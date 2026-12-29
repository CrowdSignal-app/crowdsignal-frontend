import { validateImageFile, validateSubmissionForm } from "../validation";
import {
  EVIDENCE_EXTENSION_BY_MIME,
  type EvidenceView,
  type LiveSubmissionWithEvidence,
  type SubmissionTextInput,
} from "./shared";

export type EvidenceMimeType = keyof typeof EVIDENCE_EXTENSION_BY_MIME;

export interface OpenRequestInfo {
  id: string;
  requester_wallet: string;
  status: string;
  expires_at: string;
}

export interface SubmissionInsertInput extends SubmissionTextInput {
  contributor_wallet: string;
}

export interface EvidenceInsertInput {
  submission_id: string;
  storage_path: string;
  mime_type: EvidenceMimeType;
  file_size_bytes: number;
}

export interface SubmissionStore {
  findOpenRequest(requestId: string): Promise<OpenRequestInfo | null>;
  hasSubmission(requestId: string, walletAddress: string): Promise<boolean>;
  insertSubmission(
    input: SubmissionInsertInput,
  ): Promise<{ id: string; submitted_at: string }>;
  uploadEvidence(
    storagePath: string,
    bytes: Uint8Array,
    mimeType: EvidenceMimeType,
  ): Promise<void>;
  insertEvidenceFile(input: EvidenceInsertInput): Promise<{ id: string }>;
  removeEvidenceObject(storagePath: string): Promise<void>;
  deleteSubmission(submissionId: string): Promise<void>;
  createEvidenceSignedUrl(storagePath: string): Promise<string | null>;
}

export class SubmissionServiceError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "SubmissionServiceError";
    this.status = status;
    this.code = code;
  }
}

export interface SubmissionCreatedResult {
  submission: Omit<LiveSubmissionWithEvidence, "evidence">;
  evidence: EvidenceView | null;
}

export async function createSubmission(
  store: SubmissionStore,
  input: {
    walletAddress: string;
    fields: SubmissionTextInput;
    photo: { file: File; bytes: Uint8Array } | null;
    now?: Date;
  },
): Promise<SubmissionCreatedResult> {
  const { walletAddress, fields, photo } = input;
  const now = input.now ?? new Date();

  const validation = validateSubmissionForm({
    answer: fields.answer,
    explanation: fields.explanation,
    additional_note: fields.additional_note ?? "",
    location_shared: fields.location_shared,
    latitude: fields.latitude,
    longitude: fields.longitude,
    client_captured_at: fields.client_captured_at,
    file: photo?.file ?? null,
  });
  if (!validation.ok) {
    const firstError =
      Object.values(validation.errors)[0] ?? "Invalid evidence.";
    throw new SubmissionServiceError(400, "validation_failed", firstError);
  }

  let mimeType: EvidenceMimeType | null = null;
  if (photo) {
    const problem = await validateImageFile(photo.file);
    if (problem) {
      throw new SubmissionServiceError(400, "invalid_image", problem);
    }
    if (
      photo.bytes.byteLength !== photo.file.size ||
      photo.bytes.byteLength === 0
    ) {
      throw new SubmissionServiceError(
        400,
        "invalid_image",
        "Uploaded image bytes did not match the declared file size.",
      );
    }
    mimeType = photo.file.type as EvidenceMimeType;
    if (!(mimeType in EVIDENCE_EXTENSION_BY_MIME)) {
      throw new SubmissionServiceError(
        400,
        "invalid_image",
        "Only JPEG, PNG, or WebP images are allowed.",
      );
    }
  }

  const request = await store.findOpenRequest(fields.request_id);
  if (
    !request ||
    request.status !== "OPEN" ||
    Date.parse(request.expires_at) <= now.getTime() ||
    request.requester_wallet === walletAddress
  ) {
    throw new SubmissionServiceError(
      409,
      "request_not_open",
      "This request is not open for submissions, has expired, or belongs to your wallet.",
    );
  }

  if (await store.hasSubmission(fields.request_id, walletAddress)) {
    throw new SubmissionServiceError(
      409,
      "already_submitted",
      "Your wallet has already submitted evidence for this request.",
    );
  }

  const inserted = await store.insertSubmission({
    ...validation.value,
    request_id: fields.request_id,
    contributor_wallet: walletAddress,
  });

  if (!photo || !mimeType) {
    return {
      submission: {
        id: inserted.id,
        request_id: fields.request_id,
        contributor_wallet: walletAddress,
        answer: validation.value.answer,
        explanation: validation.value.explanation,
        additional_note: validation.value.additional_note,
        location_shared: validation.value.location_shared,
        latitude: validation.value.latitude,
        longitude: validation.value.longitude,
        client_captured_at: validation.value.client_captured_at,
        submitted_at: inserted.submitted_at,
        status: "SUBMITTED",
      },
      evidence: null,
    };
  }

  const extension = EVIDENCE_EXTENSION_BY_MIME[mimeType];
  const randomPart =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const storagePath = `evidence/${inserted.id}/${randomPart}.${extension}`;

  try {
    await store.uploadEvidence(storagePath, photo.bytes, mimeType);
  } catch {
    await store.deleteSubmission(inserted.id).catch(() => undefined);
    throw new SubmissionServiceError(
      502,
      "evidence_upload_failed",
      "The photo could not be uploaded to private storage. No submission was saved; please retry.",
    );
  }

  let evidenceId: string;
  try {
    const fileRow = await store.insertEvidenceFile({
      submission_id: inserted.id,
      storage_path: storagePath,
      mime_type: mimeType,
      file_size_bytes: photo.bytes.byteLength,
    });
    evidenceId = fileRow.id;
  } catch {
    await store.removeEvidenceObject(storagePath).catch(() => undefined);
    await store.deleteSubmission(inserted.id).catch(() => undefined);
    throw new SubmissionServiceError(
      502,
      "evidence_metadata_failed",
      "The photo metadata could not be saved. No submission was saved; please retry.",
    );
  }

  const signedUrl = await store.createEvidenceSignedUrl(storagePath);

  return {
    submission: {
      id: inserted.id,
      request_id: fields.request_id,
      contributor_wallet: walletAddress,
      answer: validation.value.answer,
      explanation: validation.value.explanation,
      additional_note: validation.value.additional_note,
      location_shared: validation.value.location_shared,
      latitude: validation.value.latitude,
      longitude: validation.value.longitude,
      client_captured_at: validation.value.client_captured_at,
      submitted_at: inserted.submitted_at,
      status: "SUBMITTED",
    },
    evidence: signedUrl
      ? {
          id: evidenceId,
          mime_type: mimeType,
          file_size_bytes: photo.bytes.byteLength,
          signed_url: signedUrl,
        }
      : null,
  };
}
