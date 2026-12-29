import "server-only";

import { createClient } from "@supabase/supabase-js";
import { createWalletSupabaseClient, mapDbSubmissionRow } from "@/lib/supabase";
import {
  SIGNED_EVIDENCE_URL_TTL_SECONDS,
  type EvidenceView,
  type LiveSubmissionWithEvidence,
} from "../shared";
import type {
  EvidenceInsertInput,
  EvidenceMimeType,
  OpenRequestInfo,
  SubmissionInsertInput,
  SubmissionStore,
} from "../service";
import { getServerWalletSecrets } from "../../wallet/server/supabase-admin";

function walletClientOrThrow(token: string) {
  const client = createWalletSupabaseClient(token);
  if (!client) {
    throw new Error("Wallet Supabase client is not configured.");
  }
  return client;
}

function createAdminClient() {
  const secrets = getServerWalletSecrets();
  return createClient(secrets.supabaseUrl, secrets.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function signedUrlOrNull(url: unknown): string | null {
  return typeof url === "string" &&
    (url.startsWith("https://") || url.startsWith("http://127.0.0.1:"))
    ? url
    : null;
}

function mapEvidenceRow(
  row: Record<string, unknown>,
  signedUrl: string | null,
): EvidenceView | null {
  const mimeType = row.mime_type;
  const size = row.file_size_bytes;
  if (
    (mimeType !== "image/jpeg" &&
      mimeType !== "image/png" &&
      mimeType !== "image/webp") ||
    typeof row.id !== "string" ||
    typeof size !== "number" ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    !signedUrl
  ) {
    return null;
  }
  return {
    id: row.id,
    mime_type: mimeType,
    file_size_bytes: size,
    signed_url: signedUrl,
  };
}

export class SupabaseSubmissionStore implements SubmissionStore {
  constructor(
    private readonly token: string,
    private readonly admin = createAdminClient(),
  ) {}

  async findOpenRequest(requestId: string): Promise<OpenRequestInfo | null> {
    const { data, error } = await this.admin
      .from("requests")
      .select("id, requester_wallet, status, expires_at")
      .eq("id", requestId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    return {
      id: String(data.id),
      requester_wallet: String(data.requester_wallet),
      status: String(data.status),
      expires_at: String(data.expires_at),
    };
  }

  async hasSubmission(
    requestId: string,
    walletAddress: string,
  ): Promise<boolean> {
    const { data, error } = await this.admin
      .from("submissions")
      .select("id")
      .eq("request_id", requestId)
      .eq("contributor_wallet", walletAddress)
      .limit(1);
    if (error) throw new Error(error.message);
    return Array.isArray(data) && data.length > 0;
  }

  async insertSubmission(
    input: SubmissionInsertInput,
  ): Promise<{ id: string; submitted_at: string }> {
    const client = walletClientOrThrow(this.token);
    const { data, error } = await client
      .from("submissions")
      .insert({
        request_id: input.request_id,
        contributor_wallet: input.contributor_wallet,
        answer: input.answer,
        explanation: input.explanation,
        additional_note: input.additional_note,
        location_shared: input.location_shared,
        latitude: input.latitude,
        longitude: input.longitude,
        client_captured_at: input.client_captured_at,
      })
      .select("id, submitted_at")
      .single();
    if (error) throw new Error(error.message);
    return {
      id: String(data.id),
      submitted_at: String(data.submitted_at),
    };
  }

  async uploadEvidence(
    storagePath: string,
    bytes: Uint8Array,
    mimeType: EvidenceMimeType,
  ): Promise<void> {
    const { error } = await this.admin.storage
      .from("evidence")
      .upload(storagePath, bytes, {
        contentType: mimeType,
        upsert: false,
      });
    if (error) throw new Error(error.message);
  }

  async insertEvidenceFile(
    input: EvidenceInsertInput,
  ): Promise<{ id: string }> {
    const client = walletClientOrThrow(this.token);
    const { data, error } = await client
      .from("evidence_files")
      .insert({
        submission_id: input.submission_id,
        storage_path: input.storage_path,
        mime_type: input.mime_type,
        file_size_bytes: input.file_size_bytes,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return { id: String(data.id) };
  }

  async removeEvidenceObject(storagePath: string): Promise<void> {
    await this.admin.storage.from("evidence").remove([storagePath]);
  }

  async deleteSubmission(submissionId: string): Promise<void> {
    await this.admin.from("submissions").delete().eq("id", submissionId);
  }

  async createEvidenceSignedUrl(storagePath: string): Promise<string | null> {
    const { data, error } = await this.admin.storage
      .from("evidence")
      .createSignedUrl(storagePath, SIGNED_EVIDENCE_URL_TTL_SECONDS);
    if (error) return null;
    return signedUrlOrNull(data?.signedUrl);
  }
}

export function createSubmissionStore(token: string): SupabaseSubmissionStore {
  return new SupabaseSubmissionStore(token);
}

async function signedEvidenceForRows(
  store: SupabaseSubmissionStore,
  rows: readonly Record<string, unknown>[],
): Promise<EvidenceView | null> {
  const first = rows[0];
  if (!first || typeof first.storage_path !== "string") return null;
  const signedUrl = await store.createEvidenceSignedUrl(first.storage_path);
  return mapEvidenceRow(first, signedUrl);
}

export async function fetchRlsSubmissionsForRequest(
  token: string,
  requestId: string,
): Promise<LiveSubmissionWithEvidence[]> {
  const store = createSubmissionStore(token);
  const client = walletClientOrThrow(token);
  const { data, error } = await client
    .from("submissions")
    .select(
      "id, request_id, contributor_wallet, answer, explanation, additional_note, location_shared, latitude, longitude, client_captured_at, submitted_at, status, evidence_files (id, storage_path, mime_type, file_size_bytes)",
    )
    .eq("request_id", requestId)
    .order("submitted_at", { ascending: false });
  if (error) throw new Error(error.message);

  const results: LiveSubmissionWithEvidence[] = [];
  for (const raw of data ?? []) {
    const row = raw as Record<string, unknown>;
    const submission = mapDbSubmissionRow(row);
    if (!submission) continue;
    const files = Array.isArray(row.evidence_files)
      ? (row.evidence_files as Record<string, unknown>[])
      : [];
    results.push({
      ...submission,
      evidence: await signedEvidenceForRows(store, files),
    });
  }
  return results;
}

export async function fetchRlsSubmissionEvidence(
  token: string,
  submissionId: string,
): Promise<EvidenceView | null> {
  const store = createSubmissionStore(token);
  const client = walletClientOrThrow(token);
  const { data: submission, error: submissionError } = await client
    .from("submissions")
    .select("id")
    .eq("id", submissionId)
    .maybeSingle();
  if (submissionError) throw new Error(submissionError.message);
  if (!submission) return null;

  const { data, error } = await client
    .from("evidence_files")
    .select("id, storage_path, mime_type, file_size_bytes")
    .eq("submission_id", submissionId)
    .limit(1);
  if (error) throw new Error(error.message);
  return signedEvidenceForRows(
    store,
    (data ?? []) as Record<string, unknown>[],
  );
}
