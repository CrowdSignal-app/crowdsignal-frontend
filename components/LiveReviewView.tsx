"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  removeStorageAndNotify,
  useStorageValue,
  writeStorageAndNotify,
} from "@/hooks/use-storage-value";
import { CopyButton } from "@/components/CopyButton";
import { EmptyState, ErrorState, LoadingState } from "@/components/StatePanels";
import { SettlementControls } from "@/components/SettlementControls";
import { SourceBadge } from "@/components/SourceBadge";
import { WalletControls } from "@/components/WalletControls";
import { useWallet } from "@/components/WalletProvider";
import { formatDateTime, formatXlm, shortenAddress } from "@/lib/format";
import { reviewSelectionKey } from "@/lib/local-drafts";
import {
  fetchLiveRequestSubmissions,
  fetchLiveSubmissionEvidence,
} from "@/lib/submissions/client";
import {
  SubmissionApiError,
  type EvidenceView,
  type LiveSubmissionWithEvidence,
} from "@/lib/submissions/shared";
import type { LiveRequest } from "@/lib/types";

export function LiveReviewView({ request }: { request: LiveRequest }) {
  const { state, expireSession } = useWallet();
  const session = state.session;

  if (session.status !== "verified") {
    return (
      <div className="border-border bg-surface space-y-3 rounded-xl border p-5">
        <SourceBadge kind="live" />
        <p className="text-foreground font-semibold">
          Verify your wallet to review submissions
        </p>
        <p className="text-muted text-xs">
          Only the original requester wallet can read all submissions for this
          request via RLS.
        </p>
        <WalletControls />
      </div>
    );
  }

  if (session.walletAddress !== request.requester_wallet) {
    return (
      <div className="border-border bg-surface space-y-3 rounded-xl border p-5">
        <p className="text-foreground font-semibold">
          Only the original requester can review these submissions
        </p>
        <p className="text-muted text-xs">
          Your wallet ({shortenAddress(session.walletAddress)}) is not the
          requester for this request. Contributors can see their own submission
          on the dashboard.
        </p>
        <Link
          href={`/requests/${request.id}`}
          className="text-accent text-xs font-semibold hover:underline"
        >
          Back to request details
        </Link>
      </div>
    );
  }

  return (
    <LiveSubmissionsList
      key={session.token}
      token={session.token}
      sessionWallet={session.walletAddress}
      request={request}
      expireSession={expireSession}
    />
  );
}

function LiveSubmissionsList({
  token,
  sessionWallet,
  request,
  expireSession,
}: {
  token: string;
  sessionWallet: string;
  request: LiveRequest;
  expireSession: (reason: string) => void;
}) {
  const [result, setResult] = useState<{
    submissions: LiveSubmissionWithEvidence[];
    error: string | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState("");
  const router = useRouter();
  const selectionKey = reviewSelectionKey(request.id);
  const storedSelection = useStorageValue(selectionKey, "local");

  useEffect(() => {
    let active = true;
    void fetchLiveRequestSubmissions(token, request.id)
      .then((submissions) => {
        if (active) setResult({ submissions, error: null });
      })
      .catch((err) => {
        if (!active) return;
        if (
          err instanceof SubmissionApiError &&
          (err.status === 401 || err.code === "session_expired")
        ) {
          expireSession(
            "Your wallet session expired. Verify your wallet to review submissions.",
          );
        }
        setResult({
          submissions: [],
          error:
            err instanceof Error ? err.message : "Could not load submissions.",
        });
      });
    return () => {
      active = false;
    };
  }, [token, request.id, attempt, expireSession]);

  async function refreshEvidence(submissionId: string) {
    setRefreshingId(submissionId);
    setRefreshError("");
    try {
      const evidence = await fetchLiveSubmissionEvidence(token, submissionId);
      setResult((prev) =>
        prev
          ? {
              ...prev,
              submissions: prev.submissions.map((item) =>
                item.id === submissionId ? { ...item, evidence } : item,
              ),
            }
          : prev,
      );
    } catch (err) {
      if (
        err instanceof SubmissionApiError &&
        (err.status === 401 || err.code === "session_expired")
      ) {
        expireSession(
          "Your wallet session expired. Verify your wallet to view evidence.",
        );
      }
      setRefreshError(
        err instanceof Error
          ? err.message
          : "Could not refresh private evidence.",
      );
    } finally {
      setRefreshingId(null);
    }
  }

  if (result === null) {
    return <LoadingState label="Loading submissions…" />;
  }
  if (result.error) {
    return (
      <div className="space-y-3">
        <ErrorState message={`Could not load submissions: ${result.error}`} />
        <button
          type="button"
          onClick={() => setAttempt((value) => value + 1)}
          className="text-accent text-xs font-semibold hover:underline"
        >
          Retry
        </button>
      </div>
    );
  }
  if (result.submissions.length === 0) {
    return (
      <EmptyState
        title="No submissions yet"
        description="Contributors who submit evidence on this funded request will appear here."
        action={{
          href: `/requests/${request.id}`,
          label: "Back to request details",
        }}
      />
    );
  }

  const canSelectPayout = request.status === "OPEN";
  const validSelection =
    canSelectPayout &&
    result.submissions.some((item) => item.id === storedSelection)
      ? storedSelection
      : null;
  const selected =
    result.submissions.find((item) => item.id === validSelection) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SourceBadge kind="live" />
          <span className="text-muted text-xs">
            {result.submissions.length} submission
            {result.submissions.length === 1 ? "" : "s"} visible through RLS
          </span>
        </div>
        <button
          type="button"
          onClick={() => setAttempt((value) => value + 1)}
          className="border-border rounded-md border px-2.5 py-1 text-xs font-medium"
        >
          Refresh submissions
        </button>
      </div>
      {refreshError && (
        <p
          role="alert"
          className="text-xs font-medium text-red-700 dark:text-red-300"
        >
          {refreshError}
        </p>
      )}
      {(request.status === "PAID" ||
        request.status === "PAYOUT_PENDING" ||
        request.status === "PAYOUT_FAILED" ||
        request.status === "RECONCILIATION_REQUIRED") && (
        <SettlementControls
          action="PAYOUT"
          requestId={request.id}
          token={token}
          sessionWallet={sessionWallet}
          status={request.status}
          expiresAt={request.expires_at}
          initialPayoutTxHash={request.payout_tx_hash}
          initialRefundTxHash={request.refund_tx_hash}
          expireSession={expireSession}
          onSettled={() => router.refresh()}
        />
      )}
      {result.submissions.map((submission) => (
        <article
          key={submission.id}
          className={`bg-surface rounded-xl border p-5 ${selected?.id === submission.id ? "border-accent" : "border-border"}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-foreground text-base font-semibold">
              {submission.answer}
            </h2>
            <span className="border-border text-muted rounded border px-2 py-0.5 text-[11px] font-semibold">
              {submission.status}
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
              <dt className="text-muted">Server submission time</dt>
              <dd className="text-foreground mt-0.5">
                {formatDateTime(submission.submitted_at)}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Client capture time (separate)</dt>
              <dd className="text-foreground mt-0.5">
                {submission.client_captured_at
                  ? formatDateTime(submission.client_captured_at)
                  : "Not provided"}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted">Contributor wallet</dt>
              <dd className="text-foreground mt-0.5 flex flex-wrap items-center gap-2 font-mono break-all">
                <span>{submission.contributor_wallet}</span>
                <CopyButton value={submission.contributor_wallet} />
              </dd>
            </div>
            {submission.location_shared &&
              submission.latitude !== null &&
              submission.longitude !== null && (
                <div className="sm:col-span-2">
                  <dt className="text-muted">Shared location (approximate)</dt>
                  <dd className="text-foreground mt-0.5">
                    {submission.latitude.toFixed(4)},{" "}
                    {submission.longitude.toFixed(4)}
                  </dd>
                </div>
              )}
          </dl>
          <ul
            aria-label="Evidence indicators"
            className="mt-4 flex flex-wrap items-center gap-2 text-xs"
          >
            <li className="border-border text-muted rounded border px-2 py-1">
              Explanation included
            </li>
            <li className="border-border text-muted rounded border px-2 py-1">
              Photo {submission.evidence ? "attached" : "not attached"}
            </li>
            <li className="border-border text-muted rounded border px-2 py-1">
              Location{" "}
              {submission.location_shared ? "supplied" : "not supplied"}
            </li>
          </ul>
          {submission.evidence && (
            <div className="border-border mt-3 rounded-lg border p-3">
              <EvidenceImage evidence={submission.evidence} />
              <button
                type="button"
                disabled={refreshingId === submission.id}
                onClick={() => void refreshEvidence(submission.id)}
                className="text-accent mt-2 text-xs font-semibold hover:underline disabled:opacity-60"
              >
                {refreshingId === submission.id
                  ? "Refreshing…"
                  : "Refresh private evidence link"}
              </button>
            </div>
          )}
          <div className="border-border mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-3">
            <label className="text-foreground flex items-center gap-2 text-sm font-medium">
              <input
                type="radio"
                name="selected-submission"
                value={submission.id}
                checked={selected?.id === submission.id}
                onChange={() => {
                  if (!canSelectPayout) return;
                  writeStorageAndNotify(selectionKey, submission.id, "local");
                }}
                disabled={!canSelectPayout}
                className="accent-[#14564a]"
              />
              Select submission {shortenAddress(submission.contributor_wallet)}{" "}
              (payout preview)
            </label>
          </div>
        </article>
      ))}
      {selected && (
        <div
          aria-live="polite"
          className="border-border bg-surface rounded-xl border p-5"
        >
          <h2 className="text-foreground text-base font-semibold">
            Payout confirmation preview (LIVE SUPABASE)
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
                Amount from escrow
              </dt>
              <dd className="text-foreground mt-0.5 font-semibold">
                {formatXlm(request.reward_stroops)}
              </dd>
            </div>
          </dl>
          <p className="text-muted mt-3 text-xs">
            Only the original requester can authorize payout. The exact reward
            is read from contract and server state, never client input. This
            selection is remembered only in this browser (LOCAL BROWSER DRAFT).
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => removeStorageAndNotify(selectionKey, "local")}
              className="border-border text-muted hover:text-foreground rounded-md border px-3 py-1.5 text-xs font-medium"
            >
              Clear preview selection
            </button>
          </div>
          <div className="mt-3">
            <SettlementControls
              action="PAYOUT"
              requestId={request.id}
              token={token}
              sessionWallet={sessionWallet}
              status={request.status}
              expiresAt={request.expires_at}
              submissionId={selected.id}
              initialPayoutTxHash={request.payout_tx_hash}
              initialRefundTxHash={request.refund_tx_hash}
              expireSession={expireSession}
              onSettled={() => router.refresh()}
            />
          </div>
        </div>
      )}
      <p className="text-muted text-xs">
        Evidence indicators describe what was attached, not whether an answer is
        true. No numeric truth score is used, and no submission is labelled
        verified merely for having a photo or coordinates.
      </p>
    </div>
  );
}

function EvidenceImage({ evidence }: { evidence: EvidenceView }) {
  return (
    <div>
      <p className="text-foreground text-xs font-semibold">
        Private evidence photo ({evidence.mime_type}, {evidence.file_size_bytes}{" "}
        bytes)
      </p>
      <Image
        src={evidence.signed_url}
        alt="Private evidence photo submitted by contributor"
        width={480}
        height={320}
        unoptimized
        className="border-border mt-2 max-h-80 w-auto rounded-lg border object-contain"
      />
      <p className="text-muted mt-2 text-[11px]">
        Short-lived signed URL to a private Supabase bucket; never stored
        on-chain.
      </p>
    </div>
  );
}
