"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  removeStorageAndNotify,
  useStorageValue,
  writeStorageAndNotify,
} from "@/hooks/use-storage-value";
import { Field, INPUT_CLASS } from "@/components/Field";
import { SourceBadge } from "@/components/SourceBadge";
import { WalletControls } from "@/components/WalletControls";
import { useWallet } from "@/components/WalletProvider";
import { formatDateTime } from "@/lib/format";
import { submitEvidence } from "@/lib/submissions/client";
import {
  SubmissionApiError,
  type EvidenceView,
} from "@/lib/submissions/shared";
import type { SubmissionCreatedResult } from "@/lib/submissions/service";
import {
  deleteDraftPhoto,
  hasSubmissionDraftContent,
  loadDraftPhoto,
  parseSubmissionDraft,
  saveDraftPhoto,
  serializeSubmissionDraft,
  submissionDraftKey,
  type SubmissionDraftRecord,
} from "@/lib/local-drafts";
import {
  ALLOWED_EVIDENCE_MIME_TYPES,
  MAX_EVIDENCE_BYTES,
  validateImageFile,
  validateSubmissionForm,
  type ValidatedSubmission,
} from "@/lib/validation";

function describedBy(id: string, hasError: boolean, hasHint: boolean) {
  const ids = [
    ...(hasHint ? [`${id}-hint`] : []),
    ...(hasError ? [`${id}-error`] : []),
  ];
  return ids.length > 0 ? ids.join(" ") : undefined;
}

interface SubmissionFields {
  answer: string;
  explanation: string;
  additionalNote: string;
  locationShared: boolean;
  coords: { latitude: number; longitude: number } | null;
  clientCapturedAt: string | null;
}

const EMPTY_FIELDS: SubmissionFields = {
  answer: "",
  explanation: "",
  additionalNote: "",
  locationShared: false,
  coords: null,
  clientCapturedAt: null,
};

function fieldsFromDraft(
  draft: SubmissionDraftRecord | null,
): SubmissionFields | null {
  if (!draft) return null;
  return {
    answer: draft.answer,
    explanation: draft.explanation,
    additionalNote: draft.additionalNote,
    locationShared: draft.locationShared,
    coords:
      draft.locationShared &&
      draft.latitude !== null &&
      draft.longitude !== null
        ? { latitude: draft.latitude, longitude: draft.longitude }
        : null,
    clientCapturedAt: draft.clientCapturedAt,
  };
}

export function SubmissionForm({
  requestId,
  requestTitle,
  live = false,
}: {
  requestId: string;
  requestTitle: string;
  live?: boolean;
}) {
  const wallet = useWallet();
  const draftKey = submissionDraftKey(requestId);
  const rawDraft = useStorageValue(draftKey, "local");
  const storedDraft = useMemo(
    () => parseSubmissionDraft(rawDraft, requestId),
    [rawDraft, requestId],
  );
  const [sessionFields, setSessionFields] = useState<SubmissionFields | null>(
    null,
  );
  const fields = sessionFields ?? fieldsFromDraft(storedDraft) ?? EMPTY_FIELDS;
  const {
    answer,
    explanation,
    additionalNote,
    locationShared,
    coords,
    clientCapturedAt,
  } = fields;

  const [file, setFile] = useState<File | null>(null);
  const [photoLoadDone, setPhotoLoadDone] = useState(false);
  const [checkingFile, setCheckingFile] = useState(false);
  const [locationStatus, setLocationStatus] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [review, setReview] = useState<ValidatedSubmission | null>(null);
  const [storageNotice, setStorageNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [confirmed, setConfirmed] = useState<SubmissionCreatedResult | null>(
    null,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    void loadDraftPhoto(draftKey)
      .then(async (restored) => {
        if (cancelled) return;
        if (restored) {
          const problem = await validateImageFile(restored);
          if (cancelled) return;
          if (!problem) setFile(restored);
        }
        if (!cancelled) setPhotoLoadDone(true);
      })
      .catch(() => {
        if (!cancelled) setPhotoLoadDone(true);
      });
    return () => {
      cancelled = true;
    };
  }, [draftKey]);

  const restoredPhotoMissing = Boolean(
    storedDraft?.photo && !file && photoLoadDone,
  );
  const hasDraft = hasSubmissionDraftContent({
    ...fields,
    photo: file
      ? { name: file.name, type: file.type, size: file.size }
      : (storedDraft?.photo ?? null),
  });

  function saveDraftRecord(
    next: SubmissionFields,
    photoMeta: SubmissionDraftRecord["photo"],
  ) {
    if (
      !hasSubmissionDraftContent({
        answer: next.answer,
        explanation: next.explanation,
        additionalNote: next.additionalNote,
        locationShared: next.locationShared,
        photo: photoMeta,
      })
    ) {
      removeStorageAndNotify(draftKey, "local");
      return;
    }
    const ok = writeStorageAndNotify(
      draftKey,
      serializeSubmissionDraft(
        {
          requestId,
          answer: next.answer,
          explanation: next.explanation,
          additionalNote: next.additionalNote,
          locationShared: next.locationShared,
          latitude: next.locationShared
            ? (next.coords?.latitude ?? null)
            : null,
          longitude: next.locationShared
            ? (next.coords?.longitude ?? null)
            : null,
          clientCapturedAt: next.locationShared ? next.clientCapturedAt : null,
          photo: photoMeta,
        },
        new Date().toISOString(),
      ),
      "local",
    );
    setStorageNotice(
      ok
        ? "Draft saved only in this browser."
        : "Browser storage is full or blocked — draft is kept in memory only for this tab.",
    );
  }

  function persistTextFields(next: SubmissionFields) {
    const photoMeta = file
      ? { name: file.name, type: file.type, size: file.size }
      : (storedDraft?.photo ?? null);
    saveDraftRecord(next, photoMeta);
  }

  function updateFields(patch: Partial<SubmissionFields>) {
    const next = { ...fields, ...patch };
    setSessionFields(next);
    persistTextFields(next);
  }

  function discardDraft() {
    removeStorageAndNotify(draftKey, "local");
    void deleteDraftPhoto(draftKey);
    setSessionFields(EMPTY_FIELDS);
    setFile(null);
    setErrors({});
    setReview(null);
    setLocationStatus("");
    setStorageNotice("Local browser draft discarded from this device.");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function clearLocation() {
    updateFields({
      locationShared: false,
      coords: null,
      clientCapturedAt: null,
    });
    setLocationStatus("Location removed. Text-only evidence will be sent.");
  }

  function requestLocation() {
    setLocationStatus("");
    if (!("geolocation" in navigator)) {
      setLocationStatus("Geolocation is unavailable in this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        updateFields({
          coords: {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          },
          locationShared: true,
          clientCapturedAt: new Date().toISOString(),
        });
        setLocationStatus("Location captured for this response.");
      },
      () => {
        updateFields({
          locationShared: false,
          coords: null,
          clientCapturedAt: null,
        });
        setLocationStatus(
          "Location permission denied. You can still submit text-only evidence.",
        );
      },
      { enableHighAccuracy: false, timeout: 10000 },
    );
  }

  async function handleFileChange(selected: File | null) {
    setErrors((prev) => {
      const next = { ...prev };
      delete next.file;
      return next;
    });
    if (!selected) {
      setFile(null);
      void deleteDraftPhoto(draftKey);
      saveDraftRecord(fields, null);
      return;
    }
    setCheckingFile(true);
    const problem = await validateImageFile(selected);
    setCheckingFile(false);
    if (problem) {
      setFile(null);
      void deleteDraftPhoto(draftKey);
      saveDraftRecord(fields, null);
      setErrors((prev) => ({ ...prev, file: problem }));
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setFile(selected);
    const photoSaved = await saveDraftPhoto(draftKey, selected);
    saveDraftRecord(fields, {
      name: selected.name,
      type: selected.type,
      size: selected.size,
    });
    setStorageNotice(
      photoSaved
        ? "Draft and photo saved only in this browser (IndexedDB + localStorage)."
        : "Draft text saved in this browser, but the photo could not be stored in IndexedDB — re-select it if you refresh.",
    );
  }

  async function handleReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (checkingFile) return;
    persistTextFields(fields);
    setCheckingFile(true);
    const fileProblem = file ? await validateImageFile(file) : null;
    setCheckingFile(false);
    if (fileProblem) {
      setErrors((prev) => ({ ...prev, file: fileProblem }));
      setReview(null);
      return;
    }
    const result = validateSubmissionForm({
      answer,
      explanation,
      additional_note: additionalNote,
      location_shared: locationShared,
      latitude: coords?.latitude ?? null,
      longitude: coords?.longitude ?? null,
      client_captured_at: clientCapturedAt,
      file,
    });
    if (result.ok) {
      setErrors({});
      setSubmitError("");
      setReview(result.value);
    } else {
      setErrors(result.errors);
      setReview(null);
    }
  }

  async function handleLiveSubmit() {
    if (!review || !live || submitting) return;
    const { state, expireSession } = wallet;
    if (state.session.status !== "verified") {
      setSubmitError(
        "Connect and verify your Stellar Testnet wallet before submitting evidence.",
      );
      return;
    }
    setSubmitting(true);
    setSubmitError("");
    try {
      const result = await submitEvidence({
        token: state.session.token,
        requestId,
        fields: review,
      });
      removeStorageAndNotify(draftKey, "local");
      void deleteDraftPhoto(draftKey);
      setConfirmed(result);
      setReview(null);
      setFile(null);
      setSessionFields(EMPTY_FIELDS);
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (err) {
      if (
        err instanceof SubmissionApiError &&
        (err.status === 401 || err.code === "session_expired")
      ) {
        expireSession(
          "Your wallet session expired or was rejected. Verify your wallet to submit evidence.",
        );
      }
      setSubmitError(
        err instanceof Error ? err.message : "Evidence submission failed.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const draftBanner = (
    <div
      aria-live="polite"
      className="rounded-xl border border-sky-600/30 bg-sky-500/5 p-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <SourceBadge kind="local" />
          <span className="text-muted">
            Draft autosaves in this browser (localStorage + IndexedDB) and is
            restored after refresh.
          </span>
        </div>
        {hasDraft && (
          <button
            type="button"
            onClick={discardDraft}
            className="border-border text-foreground hover:bg-background rounded border px-2.5 py-1 text-xs font-semibold"
          >
            Discard local draft
          </button>
        )}
      </div>
      <p className="text-muted mt-2">
        Stored on this device only — not uploaded to Supabase or Storage, not
        submitted on-chain, and not visible to the requester.
        {storedDraft?.updatedAt
          ? ` Last saved ${formatDateTime(storedDraft.updatedAt)}.`
          : ""}
        {storageNotice ? ` ${storageNotice}` : ""}
      </p>
      {restoredPhotoMissing && (
        <p
          role="status"
          className="mt-2 font-medium text-amber-700 dark:text-amber-300"
        >
          Your text and location draft was restored, but the photo file (
          {storedDraft?.photo?.name}) is no longer available in browser storage.
          Please re-select the photo if you still want to include it.
        </p>
      )}
    </div>
  );

  if (confirmed && live) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-foreground text-2xl font-bold">
            Evidence submitted
          </h1>
          <SourceBadge kind="live" />
        </div>
        <p className="text-muted text-sm">
          Saved for{" "}
          <span className="text-foreground font-medium">{requestTitle}</span>.
          Your local browser draft was cleared after confirmation.
        </p>
        <dl className="divide-border border-border bg-surface divide-y rounded-xl border px-5">
          <div className="grid gap-1 py-3 sm:grid-cols-3">
            <dt className="text-muted text-xs font-medium">Answer</dt>
            <dd className="text-foreground text-sm sm:col-span-2">
              {confirmed.submission.answer}
            </dd>
          </div>
          <div className="grid gap-1 py-3 sm:grid-cols-3">
            <dt className="text-muted text-xs font-medium">
              Server submission time
            </dt>
            <dd className="text-foreground text-sm sm:col-span-2">
              {formatDateTime(confirmed.submission.submitted_at)}
            </dd>
          </div>
          <div className="grid gap-1 py-3 sm:grid-cols-3">
            <dt className="text-muted text-xs font-medium">
              Client capture time (separate)
            </dt>
            <dd className="text-foreground text-sm sm:col-span-2">
              {confirmed.submission.client_captured_at
                ? formatDateTime(confirmed.submission.client_captured_at)
                : "Not provided"}
            </dd>
          </div>
          <div className="grid gap-1 py-3 sm:grid-cols-3">
            <dt className="text-muted text-xs font-medium">Evidence</dt>
            <dd className="text-foreground text-sm sm:col-span-2">
              {confirmed.evidence
                ? `Photo stored in private evidence storage (${confirmed.evidence.mime_type}, ${confirmed.evidence.file_size_bytes} bytes)`
                : "Text-only submission"}
              {confirmed.submission.location_shared
                ? " · Location shared with requester"
                : " · No location shared"}
            </dd>
          </div>
        </dl>
        {confirmed.evidence && (
          <EvidencePreview evidence={confirmed.evidence} />
        )}
        <p className="text-muted text-xs">
          A photo or location pin is an evidence signal, not proof of truth or
          physical presence. Only you and the request&apos;s requester can read
          this submission and its private evidence via RLS.
        </p>
        <Link
          href={`/requests/${requestId}`}
          className="bg-accent hover:bg-accent-strong inline-block rounded-md px-4 py-2 text-sm font-semibold text-white"
        >
          Back to request details
        </Link>
      </div>
    );
  }

  if (review) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <h1 className="text-foreground text-2xl font-bold">Review evidence</h1>
        <p className="text-muted text-sm">
          Preview for:{" "}
          <span className="text-foreground font-medium">{requestTitle}</span>
        </p>
        {draftBanner}
        <dl className="divide-border border-border bg-surface divide-y rounded-xl border px-5">
          <div className="grid gap-1 py-3 sm:grid-cols-3">
            <dt className="text-muted text-xs font-medium">Answer</dt>
            <dd className="text-foreground text-sm sm:col-span-2">
              {review.answer}
            </dd>
          </div>
          <div className="grid gap-1 py-3 sm:grid-cols-3">
            <dt className="text-muted text-xs font-medium">Explanation</dt>
            <dd className="text-foreground text-sm sm:col-span-2">
              {review.explanation}
            </dd>
          </div>
          <div className="grid gap-1 py-3 sm:grid-cols-3">
            <dt className="text-muted text-xs font-medium">Additional note</dt>
            <dd className="text-foreground text-sm sm:col-span-2">
              {review.additional_note ?? "—"}
            </dd>
          </div>
          <div className="grid gap-1 py-3 sm:grid-cols-3">
            <dt className="text-muted text-xs font-medium">Photo</dt>
            <dd className="text-foreground text-sm sm:col-span-2">
              {review.file
                ? `${review.file.name} (${review.file.type}, ${review.file.size} bytes)`
                : "None attached"}
            </dd>
          </div>
          <div className="grid gap-1 py-3 sm:grid-cols-3">
            <dt className="text-muted text-xs font-medium">Location</dt>
            <dd className="text-foreground text-sm sm:col-span-2">
              {review.location_shared &&
              review.latitude !== null &&
              review.longitude !== null
                ? `Shared at ${review.latitude.toFixed(4)}, ${review.longitude.toFixed(4)}`
                : "Not shared"}
            </dd>
          </div>
          <div className="grid gap-1 py-3 sm:grid-cols-3">
            <dt className="text-muted text-xs font-medium">
              Client capture time
            </dt>
            <dd className="text-foreground text-sm sm:col-span-2">
              {review.client_captured_at
                ? formatDateTime(review.client_captured_at)
                : "Not recorded"}
            </dd>
          </div>
        </dl>
        <p className="text-muted text-xs">
          Server submission time is assigned by Supabase when the record is
          saved, separately from client capture time. A photo or location pin
          does not prove authenticity.
        </p>
        {live ? (
          <div className="border-border bg-surface rounded-xl border p-4">
            <div className="flex flex-wrap items-center gap-2">
              <SourceBadge kind="live" />
              <p className="text-foreground font-semibold">
                Persist evidence to Supabase
              </p>
            </div>
            <p className="text-muted mt-1 text-sm">
              Submitting writes your answer and explanation to the
              request&apos;s Supabase row set, and re-validates the photo bytes
              server-side before storing it in the private evidence bucket. Only
              you and the requester can read it.
            </p>
            {wallet.state.session.status !== "verified" ? (
              <div className="mt-3 space-y-2">
                <p className="text-muted text-xs">
                  Verify your Stellar Testnet wallet to submit this evidence.
                </p>
                <WalletControls />
              </div>
            ) : (
              <p className="text-muted mt-2 text-xs">
                Submitting as{" "}
                <span className="text-foreground font-mono break-all">
                  {wallet.state.session.walletAddress}
                </span>
              </p>
            )}
            {submitError && (
              <p
                role="alert"
                className="mt-3 rounded-md border border-red-700/40 bg-red-500/10 p-3 text-xs font-medium text-red-800 dark:text-red-300"
              >
                {submitError}
              </p>
            )}
            <button
              type="button"
              disabled={
                submitting || wallet.state.session.status !== "verified"
              }
              onClick={() => void handleLiveSubmit()}
              className="bg-accent hover:bg-accent-strong mt-3 rounded-md px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting
                ? "Submitting evidence…"
                : "Submit evidence to Supabase"}
            </button>
          </div>
        ) : (
          <div className="border-border bg-surface rounded-xl border p-4">
            <p className="text-foreground font-semibold">
              Submission not yet enabled for demo fixtures
            </p>
            <p className="text-muted mt-1 text-sm">
              This is a DEMO DATA preview. Your draft is saved only in this
              browser (LOCAL BROWSER DRAFT) so it survives a refresh; no
              evidence was uploaded to Supabase or Storage. Use a live funded
              request to submit real evidence.
            </p>
            <button
              type="button"
              disabled
              className="bg-accent mt-3 rounded-md px-4 py-2 text-sm font-semibold text-white opacity-60"
            >
              Submit evidence (demo preview only)
            </button>
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => setReview(null)}
            className="border-border text-foreground hover:bg-surface rounded-md border px-4 py-2 text-sm font-semibold"
          >
            ← Back to edit
          </button>
          <button
            type="button"
            onClick={discardDraft}
            className="border-border text-muted hover:text-foreground rounded-md border px-4 py-2 text-sm font-medium"
          >
            Discard local draft
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {draftBanner}
      <form
        onSubmit={handleReview}
        noValidate
        className="border-border bg-surface space-y-5 rounded-xl border p-5 sm:p-7"
      >
        <Field id="answer" label="Short answer" error={errors.answer}>
          <input
            id="answer"
            name="answer"
            required
            maxLength={300}
            value={answer}
            onChange={(e) => updateFields({ answer: e.target.value })}
            aria-invalid={Boolean(errors.answer)}
            aria-describedby={describedBy(
              "answer",
              Boolean(errors.answer),
              false,
            )}
            placeholder="Yes, open"
            className={INPUT_CLASS}
          />
        </Field>

        <Field
          id="explanation"
          label="Explanation"
          hint="What did you observe? 5–1500 characters."
          error={errors.explanation}
        >
          <textarea
            id="explanation"
            name="explanation"
            required
            rows={4}
            maxLength={1500}
            value={explanation}
            onChange={(e) => updateFields({ explanation: e.target.value })}
            aria-invalid={Boolean(errors.explanation)}
            aria-describedby={describedBy(
              "explanation",
              Boolean(errors.explanation),
              true,
            )}
            className={INPUT_CLASS}
          />
        </Field>

        <Field
          id="additional_note"
          label="Additional note (optional)"
          error={errors.additional_note}
        >
          <input
            id="additional_note"
            name="additional_note"
            maxLength={500}
            value={additionalNote}
            onChange={(e) => updateFields({ additionalNote: e.target.value })}
            aria-invalid={Boolean(errors.additional_note)}
            aria-describedby={describedBy(
              "additional_note",
              Boolean(errors.additional_note),
              false,
            )}
            className={INPUT_CLASS}
          />
        </Field>

        <Field
          id="file"
          label="Photo (optional)"
          hint={`JPEG, PNG, or WebP only, max ${(MAX_EVIDENCE_BYTES / 1024 / 1024).toFixed(0)} MB. Checked by MIME type, extension, size, and file signature here, and re-validated on the server on submission. Images never go on-chain. Saved locally in IndexedDB until you discard the draft.`}
          error={errors.file}
        >
          <input
            ref={fileInputRef}
            id="file"
            name="file"
            type="file"
            accept={ALLOWED_EVIDENCE_MIME_TYPES.join(",")}
            onChange={(e) => void handleFileChange(e.target.files?.[0] ?? null)}
            aria-invalid={Boolean(errors.file)}
            aria-describedby={describedBy("file", Boolean(errors.file), true)}
            className={INPUT_CLASS}
          />
          {file && (
            <p className="text-muted mt-2 text-xs">
              Currently attached:{" "}
              <span className="text-foreground font-medium">{file.name}</span> (
              {file.type}, {file.size} bytes)
            </p>
          )}
        </Field>

        <fieldset className="border-border space-y-3 rounded-lg border p-4">
          <legend className="text-foreground px-1 text-sm font-medium">
            Location (optional)
          </legend>
          <p className="text-muted text-xs">
            Only requested after you choose &ldquo;Use my location&rdquo; and
            never tracked in the background. Exact coordinates are never
            published publicly by default; a location pin does not prove you
            visited. Text-only evidence remains possible.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={requestLocation}
              className="border-border text-foreground hover:bg-background rounded-md border px-3 py-2 text-sm font-semibold"
            >
              {locationShared ? "Replace my location" : "Use my location"}
            </button>
            {locationShared && (
              <button
                type="button"
                onClick={clearLocation}
                className="border-border text-muted hover:text-foreground rounded-md border px-3 py-2 text-sm font-medium"
              >
                Remove location
              </button>
            )}
          </div>
          {locationStatus && (
            <p role="status" aria-live="polite" className="text-muted text-xs">
              {locationStatus}
            </p>
          )}
          {errors.location && (
            <p
              role="alert"
              className="text-xs font-medium text-red-700 dark:text-red-300"
            >
              {errors.location}
            </p>
          )}
          {locationShared && (
            <p className="text-foreground text-xs">
              Approximate preview in review:{" "}
              {coords
                ? `${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)}`
                : "—"}
            </p>
          )}
        </fieldset>

        <div className="border-border flex flex-wrap items-center gap-3 border-t pt-4">
          <button
            type="submit"
            disabled={checkingFile}
            className="bg-accent hover:bg-accent-strong rounded-md px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            {checkingFile ? "Checking file…" : "Review evidence"}
          </button>
          {hasDraft && (
            <button
              type="button"
              onClick={discardDraft}
              className="border-border text-foreground hover:bg-background rounded-md border px-3 py-2 text-sm font-medium"
            >
              Discard local draft
            </button>
          )}
          <Link
            href={`/requests/${requestId}`}
            className="text-muted hover:text-foreground text-sm font-medium"
          >
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}

function EvidencePreview({ evidence }: { evidence: EvidenceView }) {
  return (
    <div className="border-border bg-surface rounded-xl border p-4">
      <p className="text-foreground text-xs font-semibold">
        Private evidence preview (short-lived link)
      </p>
      <Image
        src={evidence.signed_url}
        alt="Submitted evidence photo"
        width={480}
        height={320}
        unoptimized
        className="border-border mt-3 max-h-72 w-auto rounded-lg border object-contain"
      />
      <p className="text-muted mt-2 text-[11px]">
        This signed link expires shortly; the requester can refresh access from
        the review page. The image is stored in a private Supabase bucket, never
        on-chain.
      </p>
    </div>
  );
}
