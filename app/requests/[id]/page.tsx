import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CopyButton } from "@/components/CopyButton";
import { FundingStatusLinks } from "@/components/FundingStatusLinks";
import { LiveEvidenceActions } from "@/components/LiveEvidenceActions";
import { LocalRequestDraftCard } from "@/components/LocalRequestDraftCard";
import { SourceBadge } from "@/components/SourceBadge";
import { ErrorState, LoadingState } from "@/components/StatePanels";
import { StatusBadge } from "@/components/StatusBadge";
import { DEMO_REQUEST_IDS, isDemoRequestId, isUuid } from "@/lib/ids";
import { REQUEST_CATEGORY_LABELS, type LiveRequest } from "@/lib/types";
import { formatDateTime, formatXlm } from "@/lib/format";
import {
  loadDemoRequestWithSubmissions,
  loadLiveRequestById,
} from "@/lib/server-requests";

export function generateStaticParams() {
  return DEMO_REQUEST_IDS.map((id) => ({ id }));
}

export const instant = false;

export default function RequestDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<LoadingState label="Loading request details…" />}>
      <RequestDetailsContent params={params} />
    </Suspense>
  );
}

async function RequestDetailsContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  if (isDemoRequestId(id)) {
    const { request, submissions } = await loadDemoRequestWithSubmissions(id);
    if (!request) notFound();
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="text-muted flex flex-wrap items-center gap-2 text-sm">
          <Link href="/requests" className="hover:text-foreground underline">
            ← All requests
          </Link>
          <span aria-hidden="true">/</span>
          <span className="text-foreground font-semibold">Request details</span>
          <span className="ml-auto">
            <SourceBadge kind="demo" />
          </span>
        </div>

        <div className="border-border bg-surface rounded-xl border p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-muted text-xs font-semibold tracking-wide uppercase">
              {REQUEST_CATEGORY_LABELS[request.category]}
            </span>
            <StatusBadge status={request.status} />
          </div>
          <h1 className="text-foreground mt-3 text-2xl font-bold">
            {request.title}
          </h1>
          <p className="text-foreground mt-3 text-base">{request.question}</p>
          <dl className="border-border mt-6 grid gap-4 border-t pt-5 sm:grid-cols-2">
            <div>
              <dt className="text-muted text-xs font-medium">Place</dt>
              <dd className="text-foreground mt-1 text-sm">
                {request.place_name}
              </dd>
            </div>
            <div>
              <dt className="text-muted text-xs font-medium">Reward</dt>
              <dd className="text-foreground mt-1 text-sm font-semibold">
                {formatXlm(request.reward_stroops)}
              </dd>
            </div>
            <div>
              <dt className="text-muted text-xs font-medium">Expires</dt>
              <dd className="text-foreground mt-1 text-sm">
                {formatDateTime(request.expires_at)}
              </dd>
            </div>
            <div>
              <dt className="text-muted text-xs font-medium">Created</dt>
              <dd className="text-foreground mt-1 text-sm">
                {formatDateTime(request.created_at)}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted text-xs font-medium">
                Location context (optional)
              </dt>
              <dd className="text-foreground mt-1 text-sm">
                {request.location_description ?? "None provided"}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted text-xs font-medium">
                Requester public key (demo)
              </dt>
              <dd className="text-foreground mt-1 flex flex-wrap items-center gap-2 font-mono text-xs">
                <span className="break-all">{request.requester_wallet}</span>
                <CopyButton value={request.requester_wallet} />
              </dd>
            </div>
          </dl>
        </div>

        <section
          aria-labelledby="chain-status"
          className="border-border bg-surface rounded-xl border p-6"
        >
          <h2
            id="chain-status"
            className="text-foreground text-lg font-semibold"
          >
            Escrow &amp; chain status
          </h2>
          <p className="text-muted mt-1 text-sm">
            No real contract or transaction exists for this demo fixture. Hashes
            are never invented. Timestamps are relative to page load time so
            OPEN and EXPIRED statuses stay consistent.
          </p>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted text-xs font-medium">
                Chain request ID
              </dt>
              <dd className="text-foreground mt-1 font-mono text-xs">
                {request.chain_request_id ?? "Not assigned"}
              </dd>
            </div>
            <div>
              <dt className="text-muted text-xs font-medium">Metadata hash</dt>
              <dd className="text-foreground mt-1 font-mono text-xs">
                {request.metadata_hash ?? "Not assigned"}
              </dd>
            </div>
            <div>
              <dt className="text-muted text-xs font-medium">Contract ID</dt>
              <dd className="text-foreground mt-1 font-mono text-xs">
                {request.contract_id ?? "Not deployed for this fixture"}
              </dd>
            </div>
            <div>
              <dt className="text-muted text-xs font-medium">Last sync</dt>
              <dd className="text-foreground mt-1 text-xs">
                {request.last_synced_at
                  ? formatDateTime(request.last_synced_at)
                  : "No chain synchronization"}
              </dd>
            </div>
          </dl>
        </section>

        <LocalRequestDraftCard requestId={id} />

        <section aria-labelledby="next-actions" className="space-y-3">
          <h2
            id="next-actions"
            className="text-foreground text-lg font-semibold"
          >
            Related views
          </h2>
          <div className="flex flex-wrap gap-3">
            <Link
              href={`/requests/${id}/submit`}
              className="border-border bg-surface text-foreground hover:bg-background rounded-md border px-4 py-2 text-sm font-semibold"
            >
              Evidence form preview
            </Link>
            <Link
              href={`/requests/${id}/review`}
              className="border-border bg-surface text-foreground hover:bg-background rounded-md border px-4 py-2 text-sm font-semibold"
            >
              Review list ({submissions.length} demo)
            </Link>
            <Link
              href={`/receipts/${id}`}
              className="border-border bg-surface text-foreground hover:bg-background rounded-md border px-4 py-2 text-sm font-semibold"
            >
              Receipt preview
            </Link>
          </div>
          <p className="text-muted text-xs">
            These pages show DEMO DATA previews. Your own form drafts are saved
            locally in this browser; wallet sign-in, Testnet escrow funding,
            live evidence submission, and requester-authorized payout or expired
            refund are available on real funded requests.
          </p>
        </section>
      </div>
    );
  }

  if (!isUuid(id)) {
    notFound();
  }

  const { request, canSubmit, error } = await loadLiveRequestById(id);
  if (error) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <h1 className="text-foreground text-2xl font-bold">Request details</h1>
        <ErrorState
          message={`Could not read this request from Supabase right now: ${error}`}
        />
      </div>
    );
  }
  if (!request) notFound();

  return <LiveRequestDetails request={request} canSubmit={canSubmit} />;
}

function LiveRequestDetails({
  request,
  canSubmit,
}: {
  request: LiveRequest;
  canSubmit: boolean;
}) {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="text-muted flex flex-wrap items-center gap-2 text-sm">
        <Link href="/requests" className="hover:text-foreground underline">
          ← All requests
        </Link>
        <span aria-hidden="true">/</span>
        <span className="text-foreground font-semibold">Request details</span>
        <span className="ml-auto">
          <SourceBadge kind="live" />
        </span>
      </div>

      <div className="border-border bg-surface rounded-xl border p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-muted text-xs font-semibold tracking-wide uppercase">
            {REQUEST_CATEGORY_LABELS[request.category]}
          </span>
          <StatusBadge status={request.status} />
        </div>
        <h1 className="text-foreground mt-3 text-2xl font-bold">
          {request.title}
        </h1>
        <p className="text-foreground mt-3 text-base">{request.question}</p>
        <dl className="border-border mt-6 grid gap-4 border-t pt-5 sm:grid-cols-2">
          <div>
            <dt className="text-muted text-xs font-medium">Place</dt>
            <dd className="text-foreground mt-1 text-sm">
              {request.place_name}
            </dd>
          </div>
          <div>
            <dt className="text-muted text-xs font-medium">Reward</dt>
            <dd className="text-foreground mt-1 text-sm font-semibold">
              {formatXlm(request.reward_stroops)}
            </dd>
          </div>
          <div>
            <dt className="text-muted text-xs font-medium">Expires</dt>
            <dd className="text-foreground mt-1 text-sm">
              {formatDateTime(request.expires_at)}
            </dd>
          </div>
          <div>
            <dt className="text-muted text-xs font-medium">Created</dt>
            <dd className="text-foreground mt-1 text-sm">
              {formatDateTime(request.created_at)}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-muted text-xs font-medium">Location context</dt>
            <dd className="text-foreground mt-1 text-sm">
              {request.location_description || "None provided"}
            </dd>
          </div>
          {request.evidence_guidance && (
            <div className="sm:col-span-2">
              <dt className="text-muted text-xs font-medium">
                Evidence guidance
              </dt>
              <dd className="text-foreground mt-1 text-sm">
                {request.evidence_guidance}
              </dd>
            </div>
          )}
          <div className="sm:col-span-2">
            <dt className="text-muted text-xs font-medium">
              Requester public key
            </dt>
            <dd className="text-foreground mt-1 flex flex-wrap items-center gap-2 font-mono text-xs">
              <span className="break-all">{request.requester_wallet}</span>
              <CopyButton value={request.requester_wallet} />
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-muted text-xs font-medium">Database row ID</dt>
            <dd className="text-foreground mt-1 flex flex-wrap items-center gap-2 font-mono text-xs">
              <span className="break-all">{request.id}</span>
              <CopyButton value={request.id} />
            </dd>
          </div>
        </dl>
      </div>

      <section
        aria-labelledby="live-chain-status"
        className="border-border bg-surface rounded-xl border p-6"
      >
        <h2
          id="live-chain-status"
          className="text-foreground text-lg font-semibold"
        >
          Escrow &amp; chain status
        </h2>
        <p className="text-muted mt-1 text-sm">
          Values below come from the Supabase row, updated only after the server
          verifies chain confirmation and matching contract parameters on
          Stellar Testnet. Hashes are never invented.
        </p>
        <div className="mt-4">
          <FundingStatusLinks
            contractId={request.contract_id}
            chainRequestId={request.chain_request_id}
            fundingTxHash={request.funding_tx_hash}
            payoutTxHash={request.payout_tx_hash}
            refundTxHash={request.refund_tx_hash}
            lastSyncedAt={request.last_synced_at ?? null}
          />
        </div>
        {(request.status === "PAID" ||
          request.status === "REFUNDED" ||
          request.status === "EXPIRED") && (
          <Link
            href={`/receipts/${request.id}`}
            className="text-accent mt-4 inline-block text-xs font-semibold hover:underline"
          >
            View settlement receipt →
          </Link>
        )}
        <dl className="mt-4 grid gap-3 text-xs sm:grid-cols-2">
          <div className="sm:col-span-2">
            <dt className="text-muted font-medium">Metadata hash</dt>
            <dd className="text-foreground mt-0.5 flex flex-wrap items-center gap-2 font-mono break-all">
              <span>{request.metadata_hash}</span>
              <CopyButton
                value={request.metadata_hash}
                label="Copy metadata hash"
              />
            </dd>
          </div>
        </dl>
      </section>

      <section
        aria-labelledby="private-evidence"
        className="border-border bg-surface rounded-xl border p-6"
      >
        <h2
          id="private-evidence"
          className="text-foreground text-lg font-semibold"
        >
          Submissions &amp; private evidence
        </h2>
        <p className="text-muted mt-2 text-sm">
          Evidence for real database requests is access-controlled by Supabase
          Row-Level Security: only contributors for their own submissions and
          the requester for their own request can read it (
          <code>submissions_read_own_or_requester</code>). It is never exposed
          on an anonymous public page.
        </p>
        <div className="mt-4">
          <LiveEvidenceActions
            requestId={request.id}
            requesterWallet={request.requester_wallet}
            canSubmit={canSubmit}
          />
        </div>
      </section>
    </div>
  );
}
