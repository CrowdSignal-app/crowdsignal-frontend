"use client";

import { useMemo, useState } from "react";
import { EmptyState } from "@/components/StatePanels";
import { RequestCard } from "@/components/RequestCard";
import type { DemoRequest } from "@/lib/types";

type SortKey = "newest" | "reward" | "expiring";
type StatusFilter = "all" | "OPEN" | "EXPIRED" | "FUNDING_PENDING";

export function FeedView({ requests }: { requests: readonly DemoRequest[] }) {
  const [sort, setSort] = useState<SortKey>("newest");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [query, setQuery] = useState("");

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return requests
      .filter((request) => status === "all" || request.status === status)
      .filter(
        (request) =>
          !needle ||
          `${request.title} ${request.question} ${request.place_name}`
            .toLowerCase()
            .includes(needle),
      )
      .sort((a, b) => {
        if (sort === "reward") return b.reward_stroops - a.reward_stroops;
        if (sort === "expiring")
          return Date.parse(a.expires_at) - Date.parse(b.expires_at);
        return Date.parse(b.created_at) - Date.parse(a.created_at);
      });
  }, [requests, sort, status, query]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-foreground text-2xl font-bold">
            Public requests
          </h1>
          <p className="text-muted mt-1 text-sm">
            Browse example requests. All entries are labelled DEMO DATA.
          </p>
        </div>
        <span className="border-border text-muted rounded border px-2 py-1 text-xs font-semibold">
          DEMO DATA
        </span>
      </div>

      <div className="border-border bg-surface grid gap-3 rounded-xl border p-4 sm:grid-cols-3">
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
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Title, question, or place"
            className="border-border bg-background text-foreground mt-1 w-full rounded-md border px-3 py-2 text-sm"
          />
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
            onChange={(e) => setStatus(e.target.value as StatusFilter)}
            className="border-border bg-background text-foreground mt-1 w-full rounded-md border px-3 py-2 text-sm"
          >
            <option value="all">All statuses</option>
            <option value="OPEN">Open for evidence</option>
            <option value="FUNDING_PENDING">Funding pending</option>
            <option value="EXPIRED">Expired</option>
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
            onChange={(e) => setSort(e.target.value as SortKey)}
            className="border-border bg-background text-foreground mt-1 w-full rounded-md border px-3 py-2 text-sm"
          >
            <option value="newest">Newest</option>
            <option value="reward">Highest reward</option>
            <option value="expiring">Expiring soon</option>
          </select>
        </div>
      </div>

      <p aria-live="polite" className="text-muted text-xs">
        Showing {visible.length} of {requests.length} demo requests
      </p>

      {visible.length === 0 ? (
        <EmptyState
          title="No matching requests"
          description="Try a different search term or status filter."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {visible.map((request) => (
            <RequestCard key={request.id} request={request} />
          ))}
        </div>
      )}
    </div>
  );
}
