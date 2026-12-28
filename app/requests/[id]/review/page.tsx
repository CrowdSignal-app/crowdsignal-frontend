import Link from "next/link";
import { notFound } from "next/navigation";
import { ReviewView } from "@/components/ReviewView";
import { StatusBadge } from "@/components/StatusBadge";
import {
  DEMO_REQUESTS,
  getDemoRequest,
  getDemoSubmissions,
} from "@/lib/demo-data";
import { formatDateTime, formatXlm } from "@/lib/format";

export function generateStaticParams() {
  return DEMO_REQUESTS.map((request) => ({ id: request.id }));
}

export const instant = false;

export default async function ReviewPage({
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
        <Link
          href={`/requests/${id}`}
          className="hover:text-foreground underline"
        >
          ← Request details
        </Link>
        <span aria-hidden="true">/</span>
        <span className="text-foreground font-semibold">
          Review submissions
        </span>
        <span className="border-border ml-auto rounded border px-2 py-0.5 text-xs font-semibold">
          DEMO DATA
        </span>
      </div>

      <div className="border-border bg-surface rounded-xl border p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-foreground text-xl font-bold">{request.title}</h1>
          <StatusBadge status={request.status} />
        </div>
        <p className="text-muted mt-2 text-sm">{request.question}</p>
        <p className="text-muted mt-2 text-xs">
          Escrow reward: {formatXlm(request.reward_stroops)} · Expires{" "}
          {formatDateTime(request.expires_at)}
        </p>
      </div>

      <p className="text-muted text-xs">
        Evidence indicators describe what was attached, not whether the answer
        is true. No numeric truth score is used, and no submission is labelled
        verified merely for having a photo or coordinates.
      </p>

      <ReviewView request={request} submissions={submissions} />
    </div>
  );
}
