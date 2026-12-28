import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "./ids";
import {
  REQUEST_STATUSES,
  PUBLIC_REQUEST_STATUSES,
  type LiveRequest,
} from "./types";
import { REQUEST_CATEGORIES } from "./validation";

export const PUBLIC_REQUEST_SELECT =
  "id, chain_request_id, requester_wallet, title, question, category, place_name, location_description, reward_stroops, expires_at, metadata_hash, status, contract_id, funding_tx_hash, payout_tx_hash, refund_tx_hash, created_at, updated_at";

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
