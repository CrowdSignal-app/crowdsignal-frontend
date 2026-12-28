import Link from "next/link";
import { formatDateTime, formatXlm, shortenAddress } from "@/lib/format";
import { REQUEST_CATEGORY_LABELS, type DemoRequest } from "@/lib/types";
import { StatusBadge } from "./StatusBadge";

export function RequestCard({ request }: { request: DemoRequest }) {
  return (
    <article className="border-border bg-surface flex flex-col gap-3 rounded-xl border p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-muted text-xs font-semibold tracking-wide uppercase">
          {REQUEST_CATEGORY_LABELS[request.category]}
        </span>
        <StatusBadge status={request.status} />
      </div>
      <div>
        <h3 className="text-foreground text-base font-semibold">
          <Link
            href={`/requests/${request.id}`}
            className="hover:text-accent hover:underline"
          >
            {request.title}
          </Link>
        </h3>
        <p className="text-muted mt-1.5 line-clamp-2 text-sm">
          {request.question}
        </p>
      </div>
      <dl className="border-border grid grid-cols-2 gap-3 border-t pt-3 text-xs">
        <div>
          <dt className="text-muted">Place</dt>
          <dd className="text-foreground mt-0.5 font-medium">
            {request.place_name}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Reward</dt>
          <dd className="text-foreground mt-0.5 font-semibold">
            {formatXlm(request.reward_stroops)}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Expires</dt>
          <dd className="text-foreground mt-0.5">
            {formatDateTime(request.expires_at)}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Requester (demo)</dt>
          <dd className="text-foreground mt-0.5 font-mono">
            {shortenAddress(request.requester_wallet)}
          </dd>
        </div>
      </dl>
      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="border-border text-muted rounded border px-1.5 py-0.5 text-[11px] font-semibold">
          DEMO DATA
        </span>
        <Link
          href={`/requests/${request.id}`}
          className="text-accent text-sm font-semibold hover:underline"
        >
          View details →
        </Link>
      </div>
    </article>
  );
}
