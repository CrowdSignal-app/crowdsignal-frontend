"use client";

import Link from "next/link";
import { useState } from "react";
import { RequestCard } from "@/components/RequestCard";
import { EmptyState } from "@/components/StatePanels";
import { DEMO_REQUESTS, DEMO_SUBMISSIONS } from "@/lib/demo-data";
import { formatDateTime, formatXlm, shortenAddress } from "@/lib/format";

type Tab = "requests" | "submissions";

export function DashboardView() {
  const [tab, setTab] = useState<Tab>("requests");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-foreground text-2xl font-bold">Dashboard</h1>
          <p className="text-muted mt-1 text-sm">
            Your requests and evidence responses, once a wallet is connected.
          </p>
        </div>
        <span className="border-border text-muted rounded border px-2 py-0.5 text-xs font-semibold">
          DEMO DATA
        </span>
      </div>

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
          onClick={() => setTab("requests")}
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
          onClick={() => setTab("submissions")}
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
            description="Connect a Stellar Testnet wallet to see your own requests. Wallet integration arrives in Milestone 6."
            action={{
              href: "/requests/new",
              label: "Preview create request form",
            }}
          />
          <div>
            <h2 className="text-muted text-sm font-semibold">
              Example public requests (DEMO DATA)
            </h2>
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              {DEMO_REQUESTS.slice(0, 2).map((request) => (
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
            description="Connect a wallet to see evidence you have submitted. Wallet integration arrives in Milestone 6."
            action={{ href: "/requests", label: "Browse open requests" }}
          />
          <div>
            <h2 className="text-muted text-sm font-semibold">
              Example submissions (DEMO DATA)
            </h2>
            <ul className="mt-3 space-y-3">
              {DEMO_SUBMISSIONS.map((submission) => {
                const request = DEMO_REQUESTS.find(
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
                      <span className="border-border text-muted rounded border px-1.5 py-0.5 text-[11px] font-semibold">
                        DEMO DATA
                      </span>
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
