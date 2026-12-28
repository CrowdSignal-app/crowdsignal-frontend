"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  useStorageValue,
  writeStorageAndNotify,
} from "@/hooks/use-storage-value";
import { LocalDraftsPanel } from "@/components/LocalDraftsPanel";
import { RequestCard } from "@/components/RequestCard";
import { SourceBadge } from "@/components/SourceBadge";
import { EmptyState } from "@/components/StatePanels";
import { DASHBOARD_TAB_KEY } from "@/lib/local-drafts";
import { formatDateTime, formatXlm, shortenAddress } from "@/lib/format";
import type { DemoRequest, DemoSubmission } from "@/lib/types";

type Tab = "requests" | "submissions";

export function DashboardView({
  demoRequests,
  demoSubmissions,
}: {
  demoRequests: readonly DemoRequest[];
  demoSubmissions: readonly DemoSubmission[];
}) {
  const rawTab = useStorageValue(DASHBOARD_TAB_KEY, "session");
  const [tabOverride, setTabOverride] = useState<Tab | null>(null);
  const tab: Tab =
    tabOverride ?? (rawTab === "submissions" ? "submissions" : "requests");

  function selectTab(next: Tab) {
    setTabOverride(next);
    writeStorageAndNotify(DASHBOARD_TAB_KEY, next, "session");
  }

  const demoRequestTitles = useMemo(() => {
    const map: Record<string, string> = {};
    for (const request of demoRequests) map[request.id] = request.title;
    return map;
  }, [demoRequests]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-foreground text-2xl font-bold">Dashboard</h1>
          <p className="text-muted mt-1 text-sm">
            Local browser drafts below survive refreshes on this device.
            Wallet-owned requests and submissions from Supabase require
            Milestone 6 sign-in.
          </p>
        </div>
        <SourceBadge kind="local" />
      </div>

      <LocalDraftsPanel requestTitles={demoRequestTitles} />

      <div
        role="tablist"
        aria-label="Dashboard sections"
        className="border-border flex gap-2 border-b"
      >
        <button
          type="button"
          role="tab"
          id="tab-requests"
          aria-selected={tab === "requests"}
          aria-controls="panel-requests"
          onClick={() => selectTab("requests")}
          className={`px-4 py-2 text-sm font-semibold ${tab === "requests" ? "border-accent text-accent border-b-2" : "text-muted hover:text-foreground"}`}
        >
          My requests
        </button>
        <button
          type="button"
          role="tab"
          id="tab-submissions"
          aria-selected={tab === "submissions"}
          aria-controls="panel-submissions"
          onClick={() => selectTab("submissions")}
          className={`px-4 py-2 text-sm font-semibold ${tab === "submissions" ? "border-accent text-accent border-b-2" : "text-muted hover:text-foreground"}`}
        >
          My submissions
        </button>
      </div>

      {tab === "requests" ? (
        <div
          id="panel-requests"
          role="tabpanel"
          aria-labelledby="tab-requests"
          className="space-y-4"
        >
          <EmptyState
            title="No connected wallet"
            description="Connect a Stellar Testnet wallet to see your own requests stored in Supabase. Wallet integration arrives in Milestone 6."
            action={{
              href: "/requests/new",
              label: "Preview create request form",
            }}
          />
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-muted text-sm font-semibold">
                Example public requests
              </h2>
              <SourceBadge kind="demo" />
            </div>
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              {demoRequests.slice(0, 2).map((request) => (
                <RequestCard key={request.id} request={request} />
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div
          id="panel-submissions"
          role="tabpanel"
          aria-labelledby="tab-submissions"
          className="space-y-4"
        >
          <EmptyState
            title="No connected wallet"
            description="Connect a wallet to see evidence you have submitted to Supabase. Wallet integration arrives in Milestone 6 and evidence persistence in Milestone 8."
            action={{ href: "/requests", label: "Browse open requests" }}
          />
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-muted text-sm font-semibold">
                Example submissions
              </h2>
              <SourceBadge kind="demo" />
            </div>
            <ul className="mt-3 space-y-3">
              {demoSubmissions.map((submission) => {
                const request = demoRequests.find(
                  (item) => item.id === submission.request_id,
                );
                return (
                  <li
                    key={submission.id}
                    className="border-border bg-surface rounded-xl border p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link
                        href={`/requests/${submission.request_id}/review`}
                        className="text-foreground hover:text-accent text-sm font-semibold hover:underline"
                      >
                        {request?.title ?? submission.request_id}
                      </Link>
                      <SourceBadge kind="demo" />
                    </div>
                    <p className="text-muted mt-1 text-sm">
                      {submission.answer}
                    </p>
                    <p className="text-muted mt-2 text-xs">
                      {request ? `${formatXlm(request.reward_stroops)} · ` : ""}
                      {shortenAddress(submission.contributor_wallet)} ·{" "}
                      {formatDateTime(submission.submitted_at)}
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
