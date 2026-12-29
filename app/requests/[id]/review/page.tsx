import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LocalRequestDraftCard } from "@/components/LocalRequestDraftCard";
import { LiveReviewView } from "@/components/LiveReviewView";
import { ReviewView } from "@/components/ReviewView";
import { SourceBadge } from "@/components/SourceBadge";
import { ErrorState, LoadingState } from "@/components/StatePanels";
import { StatusBadge } from "@/components/StatusBadge";
import { DEMO_REQUEST_IDS, isDemoRequestId, isUuid } from "@/lib/ids";
import { formatDateTime, formatXlm } from "@/lib/format";
import {
  loadDemoRequestWithSubmissions,
  loadLiveRequestById,
} from "@/lib/server-requests";
import type { LiveRequest } from "@/lib/types";

export function generateStaticParams() {
  return DEMO_REQUEST_IDS.map((id) => ({ id }));
}

export const instant = false;

export default function ReviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<LoadingState label="Loading review page…" />}>
      <ReviewContent params={params} />
    </Suspense>
  );
}

async function ReviewContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  if (isDemoRequestId(id)) {
    const { request, submissions } = await loadDemoRequestWithSubmissions(id);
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
          <span className="text-foreground font-semibold">
            Review submissions
          </span>
          <span className="ml-auto">
            <SourceBadge kind="demo" />
          </span>
        </div>

        <div className="border-border bg-surface rounded-xl border p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-foreground text-xl font-bold">
              {request.title}
            </h1>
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
        <LocalRequestDraftCard requestId={id} />
      </div>
    );
  }

  if (!isUuid(id)) notFound();
  const { request, error } = await loadLiveRequestById(id);
  if (error) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <h1 className="text-foreground text-2xl font-bold">
          Review submissions
        </h1>
        <ErrorState
          message={`Could not read this request from Supabase right now: ${error}`}
        />
      </div>
    );
  }
  if (!request) notFound();

  return <LiveReviewContent request={request} />;
}

function LiveReviewContent({ request }: { request: LiveRequest }) {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="text-muted flex flex-wrap items-center gap-2 text-sm">
        <Link
          href={`/requests/${request.id}`}
          className="hover:text-foreground underline"
        >
          ← Request details
        </Link>
        <span aria-hidden="true">/</span>
        <span className="text-foreground font-semibold">
          Review submissions
        </span>
        <span className="ml-auto">
          <SourceBadge kind="live" />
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

      <LiveReviewView request={request} />
      <LocalRequestDraftCard requestId={request.id} />
    </div>
  );
}
