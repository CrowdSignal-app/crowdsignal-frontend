import Link from "next/link";
import { notFound } from "next/navigation";
import { SubmissionForm } from "@/components/SubmissionForm";
import { DEMO_REQUESTS, getDemoRequest } from "@/lib/demo-data";

export function generateStaticParams() {
  return DEMO_REQUESTS.map((request) => ({ id: request.id }));
}

export const instant = false;

export default async function SubmitPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const request = getDemoRequest(id);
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
        <span className="border-border ml-auto rounded border px-2 py-0.5 text-xs font-semibold">
          DEMO DATA
        </span>
      </div>
      <div>
        <h1 className="text-foreground text-2xl font-bold">Submit evidence</h1>
        <p className="text-muted mt-1 text-sm">{request.title}</p>
        {request.status !== "OPEN" && (
          <p
            role="status"
            className="text-muted mt-2 rounded-md border border-amber-600/40 bg-amber-500/10 px-3 py-2 text-xs"
          >
            This demo request is not open for real submissions. Live submission
            will be limited to OPEN requests before expiry; this form is a UI
            preview only.
          </p>
        )}
      </div>
      <SubmissionForm requestId={id} requestTitle={request.title} />
    </div>
  );
}
