import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "./ids";
import {
  REQUEST_STATUSES,
  PUBLIC_REQUEST_STATUSES,
  SUBMISSION_STATUSES,
  type LiveRequest,
  type LiveSubmission,
} from "./types";
import { REQUEST_CATEGORIES } from "./validation";
import { WalletError } from "./wallet/errors";

export const PUBLIC_REQUEST_SELECT =
  "id, chain_request_id, requester_wallet, title, question, category, place_name, location_description, reward_stroops, expires_at, metadata_hash, status, contract_id, funding_tx_hash, payout_tx_hash, refund_tx_hash, selected_submission_id, evidence_guidance, last_synced_at, created_at, updated_at";

export const WALLET_SUBMISSION_SELECT =
  "id, request_id, contributor_wallet, answer, explanation, additional_note, location_shared, latitude, longitude, client_captured_at, submitted_at, status";

export type LiveQueryResult<T> =
  { ok: true; data: T } | { ok: false; error: string };

export function getPublicSupabaseEnv(): {
  url: string;
  anonKey: string;
} | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

export function createPublicSupabaseClient(): SupabaseClient | null {
  const env = getPublicSupabaseEnv();
  if (!env) return null;
  const noStoreFetch: typeof fetch = (input, init) =>
    fetch(input, { ...init, cache: "no-store" });
  return createClient(env.url, env.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: typeof window === "undefined" ? { fetch: noStoreFetch } : undefined,
  });
}

function requiredString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function isoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function mapDbRequestRow(
  row: Record<string, unknown>,
): LiveRequest | null {
  const id = typeof row.id === "string" && isUuid(row.id) ? row.id : null;
  const title = requiredString(row.title);
  const question = requiredString(row.question);
  const placeName = requiredString(row.place_name);
  const requesterWallet = requiredString(row.requester_wallet);
  const metadataHash = requiredString(row.metadata_hash);
  const category = REQUEST_CATEGORIES.find((item) => item === row.category);
  const status = REQUEST_STATUSES.find((item) => item === row.status);
  const createdAt = isoDate(row.created_at);
  const expiresAt = isoDate(row.expires_at);

  const rawReward =
    typeof row.reward_stroops === "string" &&
    /^\d+$/.test(row.reward_stroops.trim())
      ? Number(row.reward_stroops.trim())
      : row.reward_stroops;
  const rewardStroops =
    typeof rawReward === "number" &&
    Number.isSafeInteger(rawReward) &&
    rawReward > 0 &&
    BigInt(rawReward) <= 10_000_000_000_000n
      ? rawReward
      : null;

  if (
    !id ||
    !title ||
    !question ||
    !placeName ||
    !requesterWallet ||
    !metadataHash ||
    !category ||
    !status ||
    !createdAt ||
    !expiresAt ||
    rewardStroops === null
  ) {
    return null;
  }

  return {
    source: "live",
    id,
    title,
    question,
    category,
    place_name: placeName,
    location_description: nullableString(row.location_description),
    reward_stroops: rewardStroops,
    expires_at: expiresAt,
    created_at: createdAt,
    status,
    requester_wallet: requesterWallet,
    chain_request_id: nullableString(row.chain_request_id),
    metadata_hash: metadataHash,
    contract_id: nullableString(row.contract_id),
    funding_tx_hash: nullableString(row.funding_tx_hash),
    payout_tx_hash: nullableString(row.payout_tx_hash),
    refund_tx_hash: nullableString(row.refund_tx_hash),
    selected_submission_id: nullableString(row.selected_submission_id),
    evidence_guidance: nullableString(row.evidence_guidance),
    last_synced_at: isoDate(row.last_synced_at),
  };
}

export async function fetchPublicRequests(options?: {
  limit?: number;
}): Promise<LiveQueryResult<LiveRequest[]>> {
  const client = createPublicSupabaseClient();
  if (!client) {
    return {
      ok: false,
      error:
        "Supabase public env vars (NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY) are not configured.",
    };
  }
  const limit = Math.min(Math.max(options?.limit ?? 50, 1), 100);
  const { data, error } = await client
    .from("requests")
    .select(PUBLIC_REQUEST_SELECT)
    .in("status", [...PUBLIC_REQUEST_STATUSES])
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) return { ok: false, error: error.message };
  const rows = (data ?? [])
    .map((row) => mapDbRequestRow(row as Record<string, unknown>))
    .filter((row): row is LiveRequest => row !== null);
  return { ok: true, data: rows };
}

export async function fetchPublicRequestById(
  id: string,
): Promise<LiveQueryResult<LiveRequest | null>> {
  if (!isUuid(id)) return { ok: true, data: null };
  const client = createPublicSupabaseClient();
  if (!client) {
    return {
      ok: false,
      error:
        "Supabase public env vars (NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY) are not configured.",
    };
  }
  const { data, error } = await client
    .from("requests")
    .select(PUBLIC_REQUEST_SELECT)
    .eq("id", id)
    .in("status", [...PUBLIC_REQUEST_STATUSES])
    .maybeSingle();

  if (error) return { ok: false, error: error.message };
  if (!data) return { ok: true, data: null };
  return {
    ok: true,
    data: mapDbRequestRow(data as Record<string, unknown>),
  };
}

export function createWalletSupabaseClient(
  token: string,
): SupabaseClient | null {
  const env = getPublicSupabaseEnv();
  const trimmedToken = token.trim();
  if (!env || !trimmedToken) return null;
  const noStoreFetch: typeof fetch = (input, init) =>
    fetch(input, { ...init, cache: "no-store" });
  return createClient(env.url, env.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: { Authorization: `Bearer ${trimmedToken}` },
      fetch: noStoreFetch,
    },
  });
}

export function isJwtAuthError(error: {
  code?: string;
  message?: string;
}): boolean {
  const code = error.code ?? "";
  const message = error.message ?? "";
  return (
    code === "PGRST301" ||
    code === "PGRST302" ||
    /jwt expired|invalid jwt|jwt is invalid|token is expired/i.test(message)
  );
}

export function mapDbSubmissionRow(
  row: Record<string, unknown>,
): LiveSubmission | null {
  const id = typeof row.id === "string" && isUuid(row.id) ? row.id : null;
  const requestId =
    typeof row.request_id === "string" && isUuid(row.request_id)
      ? row.request_id
      : null;
  const contributorWallet = requiredString(row.contributor_wallet);
  const answer = requiredString(row.answer);
  const explanation = requiredString(row.explanation);
  const submittedAt = isoDate(row.submitted_at);
  const status = SUBMISSION_STATUSES.find((item) => item === row.status);

  const latitude =
    row.latitude === null
      ? null
      : typeof row.latitude === "number" && Number.isFinite(row.latitude)
        ? row.latitude
        : undefined;
  const longitude =
    row.longitude === null
      ? null
      : typeof row.longitude === "number" && Number.isFinite(row.longitude)
        ? row.longitude
        : undefined;

  if (
    !id ||
    !requestId ||
    !contributorWallet ||
    !answer ||
    !explanation ||
    !submittedAt ||
    !status ||
    typeof row.location_shared !== "boolean" ||
    latitude === undefined ||
    longitude === undefined
  ) {
    return null;
  }

  return {
    source: "live",
    id,
    request_id: requestId,
    contributor_wallet: contributorWallet,
    answer,
    explanation,
    additional_note: nullableString(row.additional_note),
    location_shared: row.location_shared,
    latitude,
    longitude,
    client_captured_at:
      typeof row.client_captured_at === "string"
        ? isoDate(row.client_captured_at)
        : null,
    submitted_at: submittedAt,
    status,
  };
}

export async function verifyWalletTokenWithSupabase(
  token: string,
  expectedWallet: string,
): Promise<void> {
  const client = createWalletSupabaseClient(token);
  if (!client) {
    throw new WalletError(
      "rpc_error",
      "Supabase public env vars are not configured.",
    );
  }
  const { data, error } = await client.rpc("current_wallet_address");
  if (error) {
    if (isJwtAuthError(error)) {
      throw new WalletError(
        "session_expired",
        "Wallet session token was rejected by Supabase. Verify your wallet again.",
      );
    }
    throw new WalletError("rpc_error", error.message);
  }
  if (data !== expectedWallet) {
    throw new WalletError(
      "account_mismatch",
      "Supabase authenticated wallet does not match the connected wallet address.",
    );
  }
}

export async function fetchWalletRequests(
  token: string,
  walletAddress: string,
  options?: { limit?: number },
): Promise<LiveQueryResult<LiveRequest[]>> {
  const client = createWalletSupabaseClient(token);
  if (!client) {
    return { ok: false, error: "Wallet Supabase client is not configured." };
  }
  const limit = Math.min(Math.max(options?.limit ?? 50, 1), 100);
  const { data, error } = await client
    .from("requests")
    .select(PUBLIC_REQUEST_SELECT)
    .eq("requester_wallet", walletAddress)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) return { ok: false, error: error.message };
  const rows = (data ?? [])
    .map((row) => mapDbRequestRow(row as Record<string, unknown>))
    .filter(
      (row): row is LiveRequest =>
        row !== null && row.requester_wallet === walletAddress,
    );
  return { ok: true, data: rows };
}

export async function fetchWalletSubmissions(
  token: string,
  walletAddress: string,
  options?: { limit?: number },
): Promise<LiveQueryResult<LiveSubmission[]>> {
  const client = createWalletSupabaseClient(token);
  if (!client) {
    return { ok: false, error: "Wallet Supabase client is not configured." };
  }
  const limit = Math.min(Math.max(options?.limit ?? 50, 1), 100);
  const { data, error } = await client
    .from("submissions")
    .select(WALLET_SUBMISSION_SELECT)
    .eq("contributor_wallet", walletAddress)
    .order("submitted_at", { ascending: false })
    .limit(limit);

  if (error) return { ok: false, error: error.message };
  const rows = (data ?? [])
    .map((row) => mapDbSubmissionRow(row as Record<string, unknown>))
    .filter(
      (row): row is LiveSubmission =>
        row !== null && row.contributor_wallet === walletAddress,
    );
  return { ok: true, data: rows };
}

export async function fetchReadableRequestTitles(
  token: string,
  requestIds: readonly string[],
): Promise<LiveQueryResult<Record<string, string>>> {
  const client = createWalletSupabaseClient(token);
  if (!client) {
    return { ok: false, error: "Wallet Supabase client is not configured." };
  }
  const ids = Array.from(new Set(requestIds.filter((id) => isUuid(id))));
  if (ids.length === 0) return { ok: true, data: {} };

  const { data, error } = await client
    .from("requests")
    .select("id, title")
    .in("id", ids)
    .limit(100);
  if (error) return { ok: false, error: error.message };

  const titles: Record<string, string> = {};
  for (const row of data ?? []) {
    const record = row as Record<string, unknown>;
    if (
      typeof record.id === "string" &&
      typeof record.title === "string" &&
      record.title.length > 0
    ) {
      titles[record.id] = record.title;
    }
  }
  return { ok: true, data: titles };
}
