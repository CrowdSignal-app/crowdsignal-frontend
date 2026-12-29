"use client";

import { useState } from "react";
import {
  removeStorageAndNotify,
  useStorageValue,
  writeStorageAndNotify,
} from "@/hooks/use-storage-value";
import { CopyButton } from "@/components/CopyButton";
import { EmptyState } from "@/components/StatePanels";
import { reviewSelectionKey } from "@/lib/local-drafts";
import { formatDateTime, formatXlm, shortenAddress } from "@/lib/format";
import type { DemoRequest, DemoSubmission } from "@/lib/types";
import { StatusBadge } from "@/components/StatusBadge";

export function ReviewView({
  request,
  submissions,
}: {
  request: DemoRequest;
  submissions: readonly DemoSubmission[];
}) {
  const selectionKey = reviewSelectionKey(request.id);
  const storedSelection = useStorageValue(selectionKey, "local");
  const [sessionSelection, setSessionSelection] = useState<
    string | null | undefined
  >(undefined);
  const canSelectPayout = request.status === "OPEN";
  const selectedId =
    sessionSelection !== undefined
      ? sessionSelection
      : canSelectPayout
        ? storedSelection
        : null;
  const selected = canSelectPayout
    ? (submissions.find((submission) => submission.id === selectedId) ?? null)
    : null;

  if (submissions.length === 0) {
    return (
      <EmptyState
        title="No demo submissions for this request"
        description="Submissions become visible here when contributors respond after wallet integration."
        action={{
          href: `/requests/${request.id}`,
          label: "Back to request details",
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      {!canSelectPayout && (
        <div
          role="status"
          className="rounded-md border border-amber-600/40 bg-amber-500/10 p-4 text-xs"
        >
          <div className="mb-2 flex items-center gap-2">
            <StatusBadge status={request.status} />
            <span className="font-semibold">
              Payout selection preview unavailable for this status
            </span>
          </div>
          <p className="text-muted">
            {request.status === "EXPIRED"
              ? "This demo request is EXPIRED. Expired escrow goes to refund for the requester, not payout to a contributor."
              : "This demo request is not funded and OPEN yet. A contributor reward can only be paid from a funded, OPEN escrow before expiry."}
          </p>
        </div>
      )}
      <fieldset disabled={!canSelectPayout}>
        <legend className="sr-only">
          Select a demo submission to preview recipient and payout amount
        </legend>
        <div className="space-y-4">
          {submissions.map((submission) => {
            const isSelected = selected?.id === submission.id;
            return (
              <article
                key={submission.id}
                className={`bg-surface rounded-xl border p-5 ${isSelected ? "border-accent" : "border-border"}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-foreground text-base font-semibold">
                    {submission.answer}
                  </h2>
                  <span className="border-border text-muted rounded border px-2 py-0.5 text-[11px] font-semibold">
                    DEMO DATA
                  </span>
                </div>
                <p className="text-foreground mt-2 text-sm">
                  {submission.explanation}
                </p>
                {submission.additional_note && (
                  <p className="text-muted mt-2 text-sm">
                    Additional note: {submission.additional_note}
                  </p>
                )}
                <dl className="border-border mt-4 grid gap-3 border-t pt-3 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-muted">Timestamp (demo fixture)</dt>
                    <dd className="text-foreground mt-0.5">
                      {formatDateTime(submission.submitted_at)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">
                      Client capture time (separate)
                    </dt>
                    <dd className="text-foreground mt-0.5">
                      {submission.client_captured_at
                        ? formatDateTime(submission.client_captured_at)
                        : "Not provided"}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-muted">Contributor wallet (demo)</dt>
                    <dd className="text-foreground mt-0.5 flex flex-wrap items-center gap-2 font-mono">
                      <span className="break-all">
                        {submission.contributor_wallet}
                      </span>
                      <CopyButton value={submission.contributor_wallet} />
                    </dd>
                  </div>
                </dl>
                <ul
                  aria-label="Evidence indicators"
                  className="mt-4 flex flex-wrap items-center gap-2 text-xs"
                >
                  <li className="border-border text-muted rounded border px-2 py-1">
                    Explanation included
                  </li>
                  <li className="border-border text-muted rounded border px-2 py-1">
                    Photo {submission.has_photo ? "attached" : "not attached"}
                  </li>
                  <li className="border-border text-muted rounded border px-2 py-1">
                    Location{" "}
                    {submission.location_supplied ? "supplied" : "not supplied"}
                  </li>
                </ul>
                {submission.has_photo && (
                  <p className="text-muted mt-2 text-xs">
                    Photo preview unavailable for demo fixtures (no real image
                    file is stored). Evidence stays in private storage once
                    uploads are enabled.
                  </p>
                )}
                <div className="border-border mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-3">
                  <label
                    className={`flex items-center gap-2 text-sm font-medium ${canSelectPayout ? "text-foreground" : "text-muted"}`}
                  >
                    <input
                      type="radio"
                      name="selected-submission"
                      value={submission.id}
                      checked={isSelected}
                      onChange={() => {
                        setSessionSelection(submission.id);
                        writeStorageAndNotify(
                          selectionKey,
                          submission.id,
                          "local",
                        );
                      }}
                      className="accent-[#14564a]"
                    />
                    Select submission{" "}
                    {shortenAddress(submission.contributor_wallet)} (preview)
                  </label>
                </div>
              </article>
            );
          })}
        </div>
      </fieldset>

      {selected && (
        <div
          aria-live="polite"
          className="border-border bg-surface rounded-xl border p-5"
        >
          <h2 className="text-foreground text-base font-semibold">
            Payout confirmation preview (DEMO DATA)
          </h2>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted text-xs font-medium">
                Recipient wallet
              </dt>
              <dd className="text-foreground mt-0.5 font-mono text-xs break-all">
                {selected.contributor_wallet}
              </dd>
            </div>
            <div>
              <dt className="text-muted text-xs font-medium">
                Amount from escrow (demo)
              </dt>
              <dd className="text-foreground mt-0.5 font-semibold">
                {formatXlm(request.reward_stroops)}
              </dd>
            </div>
          </dl>
          <p className="text-muted mt-3 text-xs">
            DEMO DATA does not authorize a real payout. On a real funded
            request, only the original requester wallet can authorize payout;
            the exact amount comes from contract state, never client input. This
            preview selection is remembered only in this browser&apos;s
            localStorage (LOCAL BROWSER DRAFT) and survives a refresh.
          </p>
          <button
            type="button"
            onClick={() => {
              setSessionSelection(null);
              removeStorageAndNotify(selectionKey, "local");
            }}
            className="border-border text-muted hover:text-foreground mt-3 mr-3 rounded-md border px-3 py-1.5 text-xs font-medium"
          >
            Clear preview selection
          </button>
          <button
            type="button"
            disabled
            title="Demo fixtures have no real escrow; open a funded live request to authorize payout"
            className="border-border text-muted mt-4 rounded-md border px-4 py-2 text-xs font-semibold opacity-70"
          >
            Approve payout on-chain (demo only)
          </button>
        </div>
      )}
    </div>
  );
}
