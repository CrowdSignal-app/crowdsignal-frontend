"use client";

import { useMemo, useState } from "react";
import {
  useStorageValue,
  writeStorageAndNotify,
} from "@/hooks/use-storage-value";
import { EmptyState, ErrorState } from "@/components/StatePanels";
import { RequestCard } from "@/components/RequestCard";
import { SourceBadge } from "@/components/SourceBadge";
import {
  FEED_FILTERS_KEY,
  parseFeedFilters,
  type FeedFilterPrefs,
  type FeedSource,
  type FeedStatus,
} from "@/lib/local-drafts";
import { fetchPublicRequests } from "@/lib/supabase";
import type { DemoRequest, LiveRequest, RequestSummary } from "@/lib/types";

export function FeedView({
  demoRequests,
  initialLiveRequests,
  initialLiveError,
  liveConfigured,
}: {
  demoRequests: readonly DemoRequest[];
  initialLiveRequests: readonly LiveRequest[];
  initialLiveError: string | null;
  liveConfigured: boolean;
}) {
  const rawFilters = useStorageValue(FEED_FILTERS_KEY, "session");
  const storedFilters = useMemo(
    () => parseFeedFilters(rawFilters),
    [rawFilters],
  );
  const [filterOverride, setFilterOverride] = useState<FeedFilterPrefs | null>(
    null,
  );
  const filters = filterOverride ?? storedFilters;
  const { sort, status, source, query } = filters;

  const [liveRequests, setLiveRequests] = useState<LiveRequest[]>(() => [
    ...initialLiveRequests,
  ]);
  const [liveError, setLiveError] = useState<string | null>(initialLiveError);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);

  function updateFilters(patch: Partial<FeedFilterPrefs>) {
    const next = { ...filters, ...patch };
    setFilterOverride(next);
    writeStorageAndNotify(FEED_FILTERS_KEY, JSON.stringify(next), "session");
  }

  async function refreshLiveRows() {
    setRefreshing(true);
    setLiveError(null);
    const result = await fetchPublicRequests({ limit: 50 });
    if (result.ok) {
      setLiveRequests(result.data);
      setRefreshedAt(new Date().toISOString());
    } else {
      setLiveError(result.error);
    }
    setRefreshing(false);
  }

  const visibleLive = useMemo(
    () => filterList(liveRequests, { sort, status, source, query }, "live"),
    [liveRequests, sort, status, source, query],
  );
  const visibleDemo = useMemo(
    () => filterList(demoRequests, { sort, status, source, query }, "demo"),
    [demoRequests, sort, status, source, query],
  );

  const showLive = source === "all" || source === "live";
  const showDemo = source === "all" || source === "demo";
  const totalVisible = visibleLive.length + visibleDemo.length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-foreground text-2xl font-bold">
            Public requests
          </h1>
          <p className="text-muted mt-1 text-sm">
            Live rows read directly from Supabase via public RLS are labelled
            LIVE SUPABASE; preview fixtures are labelled DEMO DATA.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <SourceBadge kind="live" />
          <SourceBadge kind="demo" />
        </div>
      </div>

      <div className="border-border bg-surface grid gap-3 rounded-xl border p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label
            htmlFor="feed-search"
            className="text-muted block text-xs font-medium"
          >
            Search
          </label>
          <input
            id="feed-search"
            type="search"
            value={query}
            onChange={(e) => updateFilters({ query: e.target.value })}
            placeholder="Title, question, or place"
            className="border-border bg-background text-foreground mt-1 w-full rounded-md border px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label
            htmlFor="feed-source"
            className="text-muted block text-xs font-medium"
          >
            Source
          </label>
          <select
            id="feed-source"
            value={source}
            onChange={(e) =>
              updateFilters({ source: e.target.value as FeedSource })
            }
            className="border-border bg-background text-foreground mt-1 w-full rounded-md border px-3 py-2 text-sm"
          >
            <option value="all">All sources</option>
            <option value="live">Live Supabase</option>
            <option value="demo">Demo fixtures</option>
          </select>
        </div>
        <div>
          <label
            htmlFor="feed-status"
            className="text-muted block text-xs font-medium"
          >
            Status
          </label>
          <select
            id="feed-status"
            value={status}
            onChange={(e) =>
              updateFilters({ status: e.target.value as FeedStatus })
            }
            className="border-border bg-background text-foreground mt-1 w-full rounded-md border px-3 py-2 text-sm"
          >
            <option value="all">All statuses</option>
            <option value="OPEN">Open for evidence</option>
            <option value="FUNDING_PENDING">Funding pending</option>
            <option value="EXPIRED">Expired</option>
            <option value="PAID">Paid</option>
          </select>
        </div>
        <div>
          <label
            htmlFor="feed-sort"
            className="text-muted block text-xs font-medium"
          >
            Sort by
          </label>
          <select
            id="feed-sort"
            value={sort}
            onChange={(e) =>
              updateFilters({
                sort: e.target.value as FeedFilterPrefs["sort"],
              })
            }
            className="border-border bg-background text-foreground mt-1 w-full rounded-md border px-3 py-2 text-sm"
          >
            <option value="newest">Newest</option>
            <option value="reward">Highest reward</option>
            <option value="expiring">Expiring soon</option>
          </select>
        </div>
      </div>

      <p className="text-muted text-xs">
        Filter preferences are saved only for this browser tab session
        (sessionStorage).
      </p>

      {showLive && (
        <section aria-labelledby="live-requests-heading" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="live-requests-heading"
                className="text-foreground text-lg font-semibold"
              >
                Live Supabase requests
              </h2>
              <SourceBadge kind="live" />
            </div>
            {liveConfigured && (
              <button
                type="button"
                onClick={() => void refreshLiveRows()}
                disabled={refreshing}
                className="border-border bg-surface text-foreground hover:bg-background rounded-md border px-3 py-1.5 text-xs font-semibold disabled:opacity-60"
              >
                {refreshing ? "Refreshing…" : "Refresh live rows"}
              </button>
            )}
          </div>

          {!liveConfigured ? (
            <EmptyState
              title="Supabase public connection not configured"
              description="Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (public anon key only — never a service-role key) to read live public request rows. Demo fixtures remain available below."
            />
          ) : liveError ? (
            <ErrorState
              message={`Could not read public requests from Supabase: ${liveError}`}
            />
          ) : (
            <>
              <p aria-live="polite" className="text-muted text-xs">
                {visibleLive.length} matching of {liveRequests.length} live
                public row{liveRequests.length === 1 ? "" : "s"} (statuses OPEN,
                EXPIRED, PAID, REFUNDED)
                {refreshedAt
                  ? ` · refreshed at ${new Date(refreshedAt).toISOString()}`
                  : ""}
              </p>
              {visibleLive.length === 0 ? (
                <EmptyState
                  title={
                    liveRequests.length === 0
                      ? "No live public requests yet"
                      : "No live rows match your filters"
                  }
                  description={
                    liveRequests.length === 0
                      ? "Live database reads are working. Create and fund a request on Stellar Testnet from /requests/new with a verified wallet — rows appear here publicly only once escrow funding is confirmed on-chain. DRAFT and FUNDING_PENDING rows and private evidence are never exposed publicly."
                      : "Try a different search term, status, or source filter."
                  }
                />
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {visibleLive.map((request) => (
                    <RequestCard key={request.id} request={request} />
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {showDemo && (
        <section aria-labelledby="demo-requests-heading" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="demo-requests-heading"
              className="text-foreground text-lg font-semibold"
            >
              Demo request fixtures
            </h2>
            <SourceBadge kind="demo" />
          </div>
          <p aria-live="polite" className="text-muted text-xs">
            Showing {visibleDemo.length} of {demoRequests.length} demo requests
          </p>
          {visibleDemo.length === 0 ? (
            <EmptyState
              title="No matching demo requests"
              description="Try a different search term, status, or source filter."
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {visibleDemo.map((request) => (
                <RequestCard key={request.id} request={request} />
              ))}
            </div>
          )}
        </section>
      )}

      {totalVisible === 0 && liveConfigured && !liveError && (
        <p className="sr-only">No requests match the current filters.</p>
      )}
    </div>
  );
}

function filterList(
  items: readonly RequestSummary[],
  filters: FeedFilterPrefs,
  expectedSource: "live" | "demo",
): RequestSummary[] {
  const needle = filters.query.trim().toLowerCase();
  return items
    .filter((request) =>
      expectedSource === "live" ? "source" in request : !("source" in request),
    )
    .filter(
      (request) =>
        filters.status === "all" || request.status === filters.status,
    )
    .filter(
      (request) =>
        !needle ||
        `${request.title} ${request.question} ${request.place_name}`
          .toLowerCase()
          .includes(needle),
    )
    .sort((a, b) => {
      if (filters.sort === "reward") return b.reward_stroops - a.reward_stroops;
      if (filters.sort === "expiring")
        return Date.parse(a.expires_at) - Date.parse(b.expires_at);
      return Date.parse(b.created_at) - Date.parse(a.created_at);
    });
}
