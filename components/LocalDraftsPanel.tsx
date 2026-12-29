"use client";

import Link from "next/link";
import { useMemo, useSyncExternalStore } from "react";
import {
  removeStorageAndNotify,
  subscribeStorageUpdates,
} from "@/hooks/use-storage-value";
import { formatDateTime } from "@/lib/format";
import { isDemoRequestId } from "@/lib/ids";
import {
  CREATE_DRAFT_KEY,
  SUBMISSION_DRAFT_PREFIX,
  deleteDraftPhoto,
  hasCreateDraftContent,
  hasSubmissionDraftContent,
  parseCreateDraft,
  parseSubmissionDraft,
} from "@/lib/local-drafts";
import { SourceBadge } from "./SourceBadge";

interface LocalDraftListItem {
  key: string;
  kind: "create" | "submission";
  title: string;
  detail: string;
  updatedAt: string;
  resumeHref: string | null;
}

function getSnapshot(): string {
  if (typeof window === "undefined") return "[]";
  try {
    const entries: { key: string; raw: string }[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (
        !key ||
        (key !== CREATE_DRAFT_KEY && !key.startsWith(SUBMISSION_DRAFT_PREFIX))
      ) {
        continue;
      }
      const raw = window.localStorage.getItem(key);
      if (raw !== null) entries.push({ key, raw });
    }
    entries.sort((a, b) => a.key.localeCompare(b.key));
    return JSON.stringify(entries);
  } catch {
    return "[]";
  }
}

function parseSnapshot(
  snapshot: string,
  requestTitles: Record<string, string>,
): LocalDraftListItem[] {
  try {
    const rawItems: unknown = JSON.parse(snapshot);
    if (!Array.isArray(rawItems)) return [];
    const items: LocalDraftListItem[] = [];
    for (const entry of rawItems) {
      if (
        typeof entry !== "object" ||
        entry === null ||
        !("key" in entry) ||
        typeof entry.key !== "string" ||
        !("raw" in entry) ||
        typeof entry.raw !== "string"
      ) {
        continue;
      }
      if (entry.key === CREATE_DRAFT_KEY) {
        const draft = parseCreateDraft(entry.raw);
        if (!draft || !hasCreateDraftContent(draft.values)) continue;
        items.push({
          key: entry.key,
          kind: "create",
          title: draft.values.title.trim() || "(Untitled request draft)",
          detail:
            draft.values.question.trim() ||
            draft.values.place_name.trim() ||
            "Partially filled create-request form",
          updatedAt: draft.updatedAt,
          resumeHref: "/requests/new",
        });
      } else if (entry.key.startsWith(SUBMISSION_DRAFT_PREFIX)) {
        const draft = parseSubmissionDraft(entry.raw);
        if (!draft || !hasSubmissionDraftContent(draft)) continue;
        const canResume = isDemoRequestId(draft.requestId);
        items.push({
          key: entry.key,
          kind: "submission",
          title: draft.answer.trim()
            ? `Evidence draft: “${draft.answer.trim()}”`
            : "Evidence form draft",
          detail:
            requestTitles[draft.requestId] ??
            `For request ${draft.requestId.slice(0, 8)}…${
              draft.photo ? ` · photo ${draft.photo.name}` : ""
            }`,
          updatedAt: draft.updatedAt,
          resumeHref: canResume ? `/requests/${draft.requestId}/submit` : null,
        });
      }
    }
    return items;
  } catch {
    return [];
  }
}

export function LocalDraftsPanel({
  requestTitles,
}: {
  requestTitles: Record<string, string>;
}) {
  const snapshot = useSyncExternalStore(
    subscribeStorageUpdates,
    getSnapshot,
    () => "[]",
  );
  const items = useMemo(
    () => parseSnapshot(snapshot, requestTitles),
    [snapshot, requestTitles],
  );

  async function discardItem(item: LocalDraftListItem) {
    removeStorageAndNotify(item.key, "local");
    if (item.kind === "submission") await deleteDraftPhoto(item.key);
  }

  async function discardAll() {
    for (const item of items) {
      await discardItem(item);
    }
  }

  return (
    <section
      aria-labelledby="local-drafts-heading"
      className="rounded-xl border border-sky-600/30 bg-sky-500/5 p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2
            id="local-drafts-heading"
            className="text-foreground text-base font-semibold"
          >
            Saved in this browser
          </h2>
          <SourceBadge kind="local" />
        </div>
        {items.length > 0 && (
          <button
            type="button"
            onClick={() => void discardAll()}
            className="border-border text-muted hover:text-foreground rounded-md border px-3 py-1 text-xs font-medium"
          >
            Discard all local drafts
          </button>
        )}
      </div>
      <p className="text-muted mt-2 text-xs">
        These drafts come from this device&apos;s localStorage and IndexedDB so
        they survive refreshes. They are not uploaded to Supabase, not on
        Stellar, and are not linked to a wallet. Supabase rows readable by a
        verified wallet appear separately in the wallet tabs on this dashboard.
      </p>

      {items.length === 0 ? (
        <p className="text-muted mt-4 text-sm">
          No local browser drafts saved yet. Drafts you start in the create
          request or evidence forms appear here automatically.
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {items.map((item) => (
            <li
              key={item.key}
              className="border-border bg-surface rounded-lg border p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-foreground text-sm font-semibold">
                  {item.title}
                </p>
                <span className="text-muted text-xs">
                  {formatDateTime(item.updatedAt)}
                </span>
              </div>
              <p className="text-muted mt-1 text-xs">{item.detail}</p>
              <div className="mt-3 flex flex-wrap gap-3 text-xs font-semibold">
                {item.resumeHref ? (
                  <Link
                    href={item.resumeHref}
                    className="text-accent hover:underline"
                  >
                    Resume draft →
                  </Link>
                ) : (
                  <span className="text-muted font-normal">
                    (Live evidence submission persistence arrives in Milestone
                    8; fund a request from /requests/new to give it a public
                    page)
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void discardItem(item)}
                  className="text-muted hover:text-foreground underline"
                >
                  Discard
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
