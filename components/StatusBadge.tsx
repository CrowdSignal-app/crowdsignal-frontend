import { REQUEST_STATUS_LABELS, type RequestStatus } from "@/lib/types";

const TONE: Record<RequestStatus, string> = {
  DRAFT: "border-border bg-surface text-muted",
  FUNDING_PENDING: "border-amber-600/40 bg-amber-500/10 text-foreground",
  OPEN: "border-emerald-700/40 bg-emerald-500/10 text-foreground",
  EXPIRED: "border-border bg-surface text-muted",
  PAYOUT_PENDING: "border-amber-600/40 bg-amber-500/10 text-foreground",
  PAID: "border-emerald-700/40 bg-emerald-500/10 text-foreground",
  REFUND_PENDING: "border-amber-600/40 bg-amber-500/10 text-foreground",
  REFUNDED: "border-border bg-surface text-muted",
  FUNDING_FAILED: "border-red-700/40 bg-red-500/10 text-foreground",
  PAYOUT_FAILED: "border-red-700/40 bg-red-500/10 text-foreground",
  REFUND_FAILED: "border-red-700/40 bg-red-500/10 text-foreground",
  RECONCILIATION_REQUIRED: "border-red-700/40 bg-red-500/10 text-foreground",
};

export function StatusBadge({ status }: { status: RequestStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${TONE[status]}`}
    >
      <span aria-hidden="true" className="mr-1.5">
        {status === "OPEN"
          ? "●"
          : status.endsWith("PENDING")
            ? "◐"
            : status.endsWith("FAILED") || status === "RECONCILIATION_REQUIRED"
              ? "!"
              : "○"}
      </span>
      {REQUEST_STATUS_LABELS[status]}
    </span>
  );
}
