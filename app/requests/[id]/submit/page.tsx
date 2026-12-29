import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ErrorState, LoadingState } from "@/components/StatePanels";
import { SourceBadge } from "@/components/SourceBadge";
import { SubmissionForm } from "@/components/SubmissionForm";
import { DEMO_REQUEST_IDS, isDemoRequestId, isUuid } from "@/lib/ids";
import {
  loadDemoRequestWithSubmissions,
  loadLiveRequestById,
} from "@/lib/server-requests";
import type { LiveRequest } from "@/lib/types";

export function generateStaticParams() {
  return DEMO_REQUEST_IDS.map((id) => ({ id }));
}

export const instant = false;

export default function SubmitPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<LoadingState label="Loading submission form…" />}>
      <SubmitContent params={params} />
    </Suspense>
  );
}

async function SubmitContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  if (isDemoRequestId(id)) {
    const { request } = await loadDemoRequestWithSubmissions(id);
    if (!request) notFound();
    return (
      <div className="space-y-6">
        <div className="text-muted flex flex-wrap items-center gap-2 text-sm">
          <Link
            href={`/requests/${id}`}
            className="hover:text-foreground underline"
          >
            ← Request details
          </Link>
          <span className="ml-auto">
            <SourceBadge kind="demo" />
          </span>
        </div>
        <div>
          <h1 className="text-foreground text-2xl font-bold">
            Submit evidence
          </h1>
          <p className="text-muted mt-1 text-sm">{request.title}</p>
          {request.status !== "OPEN" && (
            <p
              role="status"
              className="text-muted mt-2 rounded-md border border-amber-600/40 bg-amber-500/10 px-3 py-2 text-xs"
            >
              This demo request is not open for real submissions. Live
              submission is limited to OPEN requests before expiry; this form is
              a UI preview only.
            </p>
          )}
        </div>
        <SubmissionForm requestId={id} requestTitle={request.title} />
      </div>
    );
  }

  if (!isUuid(id)) notFound();
  const { request, canSubmit, error } = await loadLiveRequestById(id);
  if (error) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <h1 className="text-foreground text-2xl font-bold">Submit evidence</h1>
        <ErrorState
          message={`Could not read this request from Supabase right now: ${error}`}
        />
      </div>
    );
  }
  if (!request) notFound();

  return <LiveSubmitContent request={request} canSubmit={canSubmit} />;
}

function LiveSubmitContent({
  request,
  canSubmit,
}: {
  request: LiveRequest;
  canSubmit: boolean;
}) {
  return (
    <div className="space-y-6">
      <div className="text-muted flex flex-wrap items-center gap-2 text-sm">
        <Link
          href={`/requests/${request.id}`}
          className="hover:text-foreground underline"
        >
          ← Request details
        </Link>
        <span className="ml-auto">
          <SourceBadge kind="live" />
        </span>
      </div>
      <div>
        <h1 className="text-foreground text-2xl font-bold">Submit evidence</h1>
        <p className="text-muted mt-1 text-sm">{request.title}</p>
        {request.evidence_guidance && (
          <p className="text-muted mt-2 text-xs">
            Requester guidance: {request.evidence_guidance}
          </p>
        )}
        {!canSubmit && (
          <p
            role="status"
            className="text-muted mt-2 rounded-md border border-amber-600/40 bg-amber-500/10 px-3 py-2 text-xs"
          >
            This live request is not open for new submissions (status{" "}
            {request.status} or past expiry). You can still draft locally, but
            the server will reject a submission for this request.
          </p>
        )}
      </div>
      <SubmissionForm
        requestId={request.id}
        requestTitle={request.title}
        live={canSubmit}
      />
    </div>
  );
}
