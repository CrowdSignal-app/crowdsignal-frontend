import Link from "next/link";
import { notFound } from "next/navigation";
import { CopyButton } from "@/components/CopyButton";
import { StatusBadge } from "@/components/StatusBadge";
import {
  DEMO_REQUESTS,
  getDemoRequest,
  getDemoSubmissions,
} from "@/lib/demo-data";
import { formatDateTime, formatXlm } from "@/lib/format";
import { REQUEST_CATEGORY_LABELS } from "@/lib/types";

export function generateStaticParams() {
  return DEMO_REQUESTS.map((request) => ({ id: request.id }));
}

export const instant = false;

export default async function RequestDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const request = getDemoRequest(id);
  if (!request) notFound();
  const submissions = getDemoSubmissions(id);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="text-muted flex flex-wrap items-center gap-2 text-sm">
        <Link href="/requests" className="hover:text-foreground underline">
          ← All requests
        </Link>
        <span aria-hidden="true">/</span>
        <span className="text-foreground font-semibold">Request details</span>
        <span className="border-border ml-auto rounded border px-2 py-0.5 text-xs font-semibold">
          DEMO DATA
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
        <h2 id="chain-status" className="text-foreground text-lg font-semibold">
          Escrow &amp; chain status
        </h2>
        <p className="text-muted mt-1 text-sm">
          No real contract or transaction exists for this demo fixture. Hashes
          are never invented.
        </p>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted text-xs font-medium">Chain request ID</dt>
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

      <section aria-labelledby="next-actions" className="space-y-3">
        <h2 id="next-actions" className="text-foreground text-lg font-semibold">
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
          These pages show DEMO DATA previews. Wallet integration arrives in
          Milestone 6, escrow funding in Milestone 7, evidence persistence in
          Milestone 8, and on-chain payout in Milestone 9.
        </p>
      </section>
    </div>
  );
}
