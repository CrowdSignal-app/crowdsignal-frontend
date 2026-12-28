"use client";

import Link from "next/link";
import { useState } from "react";
import {
  removeStorageAndNotify,
  useStorageValue,
} from "@/hooks/use-storage-value";
import { formatDateTime } from "@/lib/format";
import {
  deleteDraftPhoto,
  hasSubmissionDraftContent,
  parseSubmissionDraft,
  submissionDraftKey,
} from "@/lib/local-drafts";
import { SourceBadge } from "./SourceBadge";

export function LocalRequestDraftCard({
  requestId,
  showResumeLink = true,
}: {
  requestId: string;
  showResumeLink?: boolean;
}) {
  const key = submissionDraftKey(requestId);
  const raw = useStorageValue(key, "local");
  const [discarding, setDiscarding] = useState(false);
  const draft = parseSubmissionDraft(raw, requestId);

  if (!draft || !hasSubmissionDraftContent(draft)) return null;

  async function discard() {
    setDiscarding(true);
    removeStorageAndNotify(key, "local");
    await deleteDraftPhoto(key);
    setDiscarding(false);
  }

  return (
    <aside
      aria-label="Local browser draft for this request"
      className="rounded-xl border border-sky-600/40 bg-sky-500/5 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SourceBadge kind="local" />
          <span className="text-muted text-xs">
            Saved in this browser at {formatDateTime(draft.updatedAt)}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {showResumeLink && (
            <Link
              href={`/requests/${requestId}/submit`}
              className="text-accent text-xs font-semibold hover:underline"
            >
              Resume draft →
            </Link>
          )}
          <button
            type="button"
            onClick={() => void discard()}
            disabled={discarding}
            className="border-border text-foreground hover:bg-background rounded border px-2 py-1 text-xs font-medium disabled:opacity-60"
          >
            {discarding ? "Discarding…" : "Discard local draft"}
          </button>
        </div>
      </div>
      <p className="text-foreground mt-2 text-sm">
        {draft.answer ? `“${draft.answer}”` : "Answer not filled yet"}
        {draft.explanation ? ` — ${draft.explanation}` : ""}
      </p>
      <p className="text-muted mt-2 text-xs">
        This draft survives page refreshes on this device only. It has{" "}
        <strong>not</strong> been uploaded to Supabase or submitted on-chain, is
        not visible to the requester, and cannot be selected for payout.
      </p>
    </aside>
  );
}
