import { connection } from "next/server";
import {
  getDemoRequest,
  getDemoRequests,
  getDemoSubmissions,
} from "./demo-data";
import {
  fetchPublicRequestById,
  fetchPublicRequests,
  getPublicSupabaseEnv,
} from "./supabase";
import type { DemoRequest, DemoSubmission, LiveRequest } from "./types";

export interface LiveFeedLoadResult {
  liveConfigured: boolean;
  liveRequests: LiveRequest[];
  liveError: string | null;
}

export async function loadLiveFeed(limit = 50): Promise<LiveFeedLoadResult> {
  await connection();
  const liveConfigured = getPublicSupabaseEnv() !== null;
  if (!liveConfigured) {
    return { liveConfigured: false, liveRequests: [], liveError: null };
  }
  const result = await fetchPublicRequests({ limit });
  return {
    liveConfigured: true,
    liveRequests: result.ok ? result.data : [],
    liveError: result.ok ? null : result.error,
  };
}

export async function loadDemoRequestsWithNow(): Promise<{
  requests: DemoRequest[];
  now: Date;
}> {
  await connection();
  const now = new Date();
  return { requests: getDemoRequests(now), now };
}

export async function loadDemoRequestWithSubmissions(id: string): Promise<{
  request: DemoRequest | undefined;
  submissions: DemoSubmission[];
}> {
  await connection();
  const now = new Date();
  return {
    request: getDemoRequest(id, now),
    submissions: getDemoSubmissions(id, now),
  };
}

export async function loadDemoSubmissions(
  requestId: string,
): Promise<DemoSubmission[]> {
  await connection();
  return getDemoSubmissions(requestId, new Date());
}

export async function loadLiveRequestById(id: string): Promise<{
  request: LiveRequest | null;
  canSubmit: boolean;
  error: string | null;
}> {
  await connection();
  const result = await fetchPublicRequestById(id);
  const now = Date.now();
  const request = result.ok ? result.data : null;
  return {
    request,
    canSubmit:
      request !== null &&
      request.status === "OPEN" &&
      Date.parse(request.expires_at) > now,
    error: result.ok ? null : result.error,
  };
}
