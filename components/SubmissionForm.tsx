"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { Field, INPUT_CLASS } from "@/components/Field";
import { formatDateTime } from "@/lib/format";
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

export function SubmissionForm({
  requestId,
  requestTitle,
}: {
  requestId: string;
  requestTitle: string;
}) {
  const [answer, setAnswer] = useState("");
  const [explanation, setExplanation] = useState("");
  const [additionalNote, setAdditionalNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [checkingFile, setCheckingFile] = useState(false);
  const [locationShared, setLocationShared] = useState(false);
  const [coords, setCoords] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [clientCapturedAt, setClientCapturedAt] = useState<string | null>(null);
  const [locationStatus, setLocationStatus] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [review, setReview] = useState<ValidatedSubmission | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function clearLocation() {
    setLocationShared(false);
    setCoords(null);
    setClientCapturedAt(null);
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
        setCoords({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
        setLocationShared(true);
        setClientCapturedAt(new Date().toISOString());
        setLocationStatus("Location captured for this response.");
      },
      () => {
        setLocationShared(false);
        setCoords(null);
        setClientCapturedAt(null);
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
      return;
    }
    setCheckingFile(true);
    const problem = await validateImageFile(selected);
    setCheckingFile(false);
    if (problem) {
      setFile(null);
      setErrors((prev) => ({ ...prev, file: problem }));
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setFile(selected);
  }

  async function handleReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (checkingFile) return;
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
      setReview(result.value);
    } else {
      setErrors(result.errors);
      setReview(null);
    }
  }

  if (review) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <h1 className="text-foreground text-2xl font-bold">Review evidence</h1>
        <p className="text-muted text-sm">
          Preview for:{" "}
          <span className="text-foreground font-medium">{requestTitle}</span>
        </p>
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
          Server submission time is assigned when the record is persisted in
          Milestone 8, separately from client capture time. A photo or location
          pin does not prove authenticity.
        </p>
        <div className="border-border bg-surface rounded-xl border p-4">
          <p className="text-foreground font-semibold">
            Submission not yet enabled (Milestone 8)
          </p>
          <p className="text-muted mt-1 text-sm">
            Wallet-authenticated evidence persistence arrives in Milestone 8. No
            data has been uploaded or saved.
          </p>
          <button
            type="button"
            disabled
            className="bg-accent mt-3 rounded-md px-4 py-2 text-sm font-semibold text-white opacity-60"
          >
            Submit evidence (not yet available)
          </button>
        </div>
        <button
          type="button"
          onClick={() => setReview(null)}
          className="border-border text-foreground hover:bg-surface rounded-md border px-4 py-2 text-sm font-semibold"
        >
          ← Back to edit
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleReview}
      noValidate
      className="border-border bg-surface mx-auto max-w-3xl space-y-5 rounded-xl border p-5 sm:p-7"
    >
      <Field id="answer" label="Short answer" error={errors.answer}>
        <input
          id="answer"
          name="answer"
          required
          maxLength={300}
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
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
          onChange={(e) => setExplanation(e.target.value)}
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
          onChange={(e) => setAdditionalNote(e.target.value)}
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
        hint={`JPEG, PNG, or WebP only, max ${(MAX_EVIDENCE_BYTES / 1024 / 1024).toFixed(0)} MB. Checked by MIME type, extension, size, and file signature here, with server-side re-validation when uploads are enabled. Images never go on-chain.`}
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
      </Field>

      <fieldset className="border-border space-y-3 rounded-lg border p-4">
        <legend className="text-foreground px-1 text-sm font-medium">
          Location (optional)
        </legend>
        <p className="text-muted text-xs">
          Only requested after you choose &ldquo;Use my location&rdquo; and
          never tracked in the background. Exact coordinates are never published
          publicly by default; a location pin does not prove you visited.
          Text-only evidence remains possible.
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
        <Link
          href={`/requests/${requestId}`}
          className="text-muted hover:text-foreground text-sm font-medium"
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}
