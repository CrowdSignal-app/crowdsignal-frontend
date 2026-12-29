import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CopyButton } from "@/components/CopyButton";
import { FundingStatusLinks } from "@/components/FundingStatusLinks";
import { SourceBadge } from "@/components/SourceBadge";
import { LoadingState } from "@/components/StatePanels";
import { StatusBadge } from "@/components/StatusBadge";
import { DEMO_REQUEST_IDS, isDemoRequestId, isUuid } from "@/lib/ids";
import { formatDateTime, formatXlm } from "@/lib/format";
import {
  loadDemoRequestWithSubmissions,
  loadLiveRequestById,
} from "@/lib/server-requests";
import type { DemoRequest, LiveRequest } from "@/lib/types";

export function generateStaticParams() {
  return DEMO_REQUEST_IDS.map((id) => ({ id }));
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

type ReceiptRequest = Pick<
  DemoRequest | LiveRequest,
  | "id"
  | "title"
  | "question"
  | "status"
  | "requester_wallet"
  | "reward_stroops"
  | "expires_at"
  | "created_at"
  | "chain_request_id"
  | "metadata_hash"
  | "contract_id"
  | "funding_tx_hash"
  | "payout_tx_hash"
  | "refund_tx_hash"
  | "last_synced_at"
> & {
  selected_label: string | null;
};

async function ReceiptContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  let request: ReceiptRequest;
  let source: "demo" | "live";

  if (isDemoRequestId(id)) {
    const demo = (await loadDemoRequestWithSubmissions(id)).request;
    if (!demo) notFound();
    request = {
      ...demo,
      selected_label: demo.selected_contributor_wallet,
    };
    source = "demo";
  } else {
    if (!isUuid(id)) notFound();
    const live = (await loadLiveRequestById(id)).request;
    if (
      !live ||
      (live.status !== "PAID" &&
        live.status !== "REFUNDED" &&
        live.status !== "EXPIRED")
    ) {
      notFound();
    }
    request = {
      ...live,
      selected_label:
        live.status === "PAID" && live.selected_submission_id
          ? `Submission ${live.selected_submission_id}`
          : live.status === "PAID"
            ? "Selected on-chain (submission ID not public)"
            : null,
    };
    source = "live";
  }

  const isSettled = request.status === "PAID" || request.status === "REFUNDED";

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
          <SourceBadge kind={source} />
        </span>
      </div>

      <div className="border-border bg-surface rounded-xl border p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-foreground text-2xl font-bold">
            {source === "demo" ? "Receipt preview" : "Settlement receipt"}
          </h1>
          <StatusBadge status={request.status} />
        </div>
        <p className="text-muted mt-2 text-sm">
          {source === "demo"
            ? "No real transaction has occurred for this demo fixture. Pending or unknown transactions are never shown as success."
            : isSettled
              ? "Confirmed settlement from the Stellar Testnet escrow contract and the Supabase row. Payout and refund are mutually exclusive."
              : "This escrow expired without a confirmed payout or refund yet. Hashes are never invented."}
        </p>

        <dl className="border-border mt-6 grid gap-5 border-t pt-5 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <dt className="text-muted text-xs font-medium">Question</dt>
            <dd className="text-foreground mt-1 text-sm">{request.question}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-muted text-xs font-medium">Request ID</dt>
            <dd className="text-foreground mt-1 flex flex-wrap items-center gap-2 font-mono text-xs">
              <span>{request.id}</span>
              <CopyButton value={request.id} />
            </dd>
          </div>
          <div>
            <dt className="text-muted text-xs font-medium">Chain request ID</dt>
            <dd className="text-foreground mt-1 font-mono text-xs break-all">
              {request.chain_request_id ?? "Not assigned"}
            </dd>
          </div>
          <div>
            <dt className="text-muted text-xs font-medium">Metadata hash</dt>
            <dd className="text-foreground mt-1 font-mono text-xs break-all">
              {request.metadata_hash ?? "Not assigned"}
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
          <div className="sm:col-span-2">
            <dt className="text-muted text-xs font-medium">
              {request.status === "REFUNDED"
                ? "Settlement type"
                : "Selected contributor"}
            </dt>
            <dd className="text-foreground mt-1 font-mono text-xs break-all">
              {request.status === "REFUNDED"
                ? "Expired escrow refund to requester"
                : (request.selected_label ?? "None selected")}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-muted text-xs font-medium">
              Contract ID (Testnet)
            </dt>
            <dd className="text-foreground mt-1 font-mono text-xs break-all">
              {request.contract_id ?? "Not deployed for this fixture"}
            </dd>
          </div>
        </dl>

        <div className="border-border mt-5 border-t pt-5">
          <FundingStatusLinks
            contractId={request.contract_id}
            chainRequestId={request.chain_request_id}
            fundingTxHash={request.funding_tx_hash}
            payoutTxHash={request.payout_tx_hash}
            refundTxHash={request.refund_tx_hash}
            lastSyncedAt={request.last_synced_at ?? null}
          />
        </div>
      </div>
    </div>
  );
}
