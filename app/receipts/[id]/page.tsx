import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CopyButton } from "@/components/CopyButton";
import { SourceBadge } from "@/components/SourceBadge";
import { LoadingState } from "@/components/StatePanels";
import { StatusBadge } from "@/components/StatusBadge";
import { DEMO_REQUEST_IDS } from "@/lib/ids";
import { formatDateTime, formatXlm } from "@/lib/format";
import { loadDemoRequestWithSubmissions } from "@/lib/server-requests";

export function generateStaticParams() {
  return DEMO_REQUEST_IDS.map((id) => ({ id }));
}

function ExplorerLink({ label, hash }: { label: string; hash: string | null }) {
  return (
    <div>
      <dt className="text-muted text-xs font-medium">{label}</dt>
      <dd className="text-foreground mt-1 font-mono text-xs break-all">
        {hash ?? "No confirmed transaction yet"}
      </dd>
      {hash && (
        <a
          href={`https://stellar.expert/explorer/testnet/tx/${hash}`}
          className="text-accent mt-1 inline-block text-xs font-semibold underline"
        >
          View on Stellar Testnet explorer
        </a>
      )}
    </div>
  );
}

export const instant = false;

export default function ReceiptPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<LoadingState label="Loading receipt…" />}>
      <ReceiptContent params={params} />
    </Suspense>
  );
}

async function ReceiptContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { request } = await loadDemoRequestWithSubmissions(id);
  if (!request) notFound();

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="text-muted flex flex-wrap items-center gap-2 text-sm">
        <Link
          href={`/requests/${id}`}
          className="hover:text-foreground underline"
        >
          ← Request details
        </Link>
        <span aria-hidden="true">/</span>
        <span className="text-foreground font-semibold">Receipt</span>
        <span className="ml-auto">
          <SourceBadge kind="demo" />
        </span>
      </div>

      <div className="border-border bg-surface rounded-xl border p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-foreground text-2xl font-bold">
            Receipt preview
          </h1>
          <StatusBadge status={request.status} />
        </div>
        <p className="text-muted mt-2 text-sm">
          No real transaction has occurred for this demo fixture. Pending or
          unknown transactions are never shown as success.
        </p>

        <dl className="border-border mt-6 grid gap-5 border-t pt-5 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <dt className="text-muted text-xs font-medium">Question</dt>
            <dd className="text-foreground mt-1 text-sm">{request.question}</dd>
          </div>
          <div>
            <dt className="text-muted text-xs font-medium">
              Request ID (demo)
            </dt>
            <dd className="text-foreground mt-1 flex flex-wrap items-center gap-2 font-mono text-xs">
              <span>{request.id}</span>
              <CopyButton value={request.id} />
            </dd>
          </div>
          <div>
            <dt className="text-muted text-xs font-medium">Chain request ID</dt>
            <dd className="text-foreground mt-1 font-mono text-xs">
              {request.chain_request_id ?? "Not assigned"}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-muted text-xs font-medium">
              Requester public key
            </dt>
            <dd className="text-foreground mt-1 flex flex-wrap items-center gap-2 font-mono text-xs break-all">
              <span>{request.requester_wallet}</span>
              <CopyButton value={request.requester_wallet} />
            </dd>
          </div>
          <div>
            <dt className="text-muted text-xs font-medium">Reward</dt>
            <dd className="text-foreground mt-1 text-sm font-semibold">
              {formatXlm(request.reward_stroops)}
            </dd>
          </div>
          <div>
            <dt className="text-muted text-xs font-medium">Expiry</dt>
            <dd className="text-foreground mt-1 text-sm">
              {formatDateTime(request.expires_at)}
            </dd>
          </div>
          <div>
            <dt className="text-muted text-xs font-medium">
              Selected contributor
            </dt>
            <dd className="text-foreground mt-1 text-sm">
              {request.selected_contributor_wallet ?? "None selected"}
            </dd>
          </div>
          <div>
            <dt className="text-muted text-xs font-medium">Contract ID</dt>
            <dd className="text-foreground mt-1 font-mono text-xs break-all">
              {request.contract_id ?? "Not deployed for this fixture"}
            </dd>
          </div>
          <ExplorerLink
            label="Funding transaction hash"
            hash={request.funding_tx_hash}
          />
          <ExplorerLink
            label="Payout transaction hash"
            hash={request.payout_tx_hash}
          />
          <ExplorerLink
            label="Refund transaction hash"
            hash={request.refund_tx_hash}
          />
          <div>
            <dt className="text-muted text-xs font-medium">
              Last synchronization
            </dt>
            <dd className="text-foreground mt-1 text-xs">
              {request.last_synced_at
                ? formatDateTime(request.last_synced_at)
                : "No chain synchronization"}
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
