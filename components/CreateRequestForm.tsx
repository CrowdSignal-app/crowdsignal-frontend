"use client";

import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";
import {
  removeStorageAndNotify,
  useStorageValue,
  writeStorageAndNotify,
} from "@/hooks/use-storage-value";
import { Field, INPUT_CLASS } from "@/components/Field";
import { FundingControls } from "@/components/FundingControls";
import { SourceBadge } from "@/components/SourceBadge";
import {
  draftInputFromValidatedForm,
  type FundingSyncResult,
} from "@/lib/funding/shared";
import { formatDateTime, formatXlm } from "@/lib/format";
import {
  CREATE_DRAFT_KEY,
  hasCreateDraftContent,
  parseCreateDraft,
  serializeCreateDraft,
} from "@/lib/local-drafts";
import {
  REQUEST_CATEGORIES,
  validateCreateRequestForm,
  type CreateRequestFormValues,
  type ValidatedCreateRequest,
} from "@/lib/validation";
import { REQUEST_CATEGORY_LABELS } from "@/lib/types";

function describedBy(id: string, hasError: boolean, hasHint = false) {
  const ids = [
    ...(hasHint ? [`${id}-hint`] : []),
    ...(hasError ? [`${id}-error`] : []),
  ];
  return ids.length > 0 ? ids.join(" ") : undefined;
}

const INITIAL: CreateRequestFormValues = {
  title: "",
  question: "",
  category: "shop_open",
  place_name: "",
  location_description: "",
  latitude: "",
  longitude: "",
  radius_meters: "",
  reward_xlm: "10",
  expires_at_local: "",
  evidence_guidance: "",
};

export function CreateRequestForm() {
  const rawDraft = useStorageValue(CREATE_DRAFT_KEY, "local");
  const storedDraft = useMemo(() => parseCreateDraft(rawDraft), [rawDraft]);
  const [sessionValues, setSessionValues] =
    useState<CreateRequestFormValues | null>(null);
  const values = sessionValues ?? storedDraft?.values ?? INITIAL;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [review, setReview] = useState<ValidatedCreateRequest | null>(null);
  const [locationStatus, setLocationStatus] = useState("");
  const [storageNotice, setStorageNotice] = useState("");
  const [confirmedRequestId, setConfirmedRequestId] = useState<string | null>(
    null,
  );
  const draftInput = useMemo(
    () => (review ? draftInputFromValidatedForm(review) : null),
    [review],
  );

  function handleFundingFinished(result: FundingSyncResult) {
    if (result.outcome === "confirmed") {
      removeStorageAndNotify(CREATE_DRAFT_KEY, "local");
      setConfirmedRequestId(result.request.id);
    }
  }

  const hasDraft = hasCreateDraftContent(values);

  function persistDraft(next: CreateRequestFormValues) {
    if (!hasCreateDraftContent(next)) {
      removeStorageAndNotify(CREATE_DRAFT_KEY, "local");
      return;
    }
    const ok = writeStorageAndNotify(
      CREATE_DRAFT_KEY,
      serializeCreateDraft(next, false, new Date().toISOString()),
      "local",
    );
    setStorageNotice(
      ok
        ? "Draft saved only in this browser."
        : "Browser storage is full or blocked — draft is kept in memory only for this tab.",
    );
  }

  function discardDraft() {
    removeStorageAndNotify(CREATE_DRAFT_KEY, "local");
    setSessionValues(INITIAL);
    setErrors({});
    setReview(null);
    setLocationStatus("");
    setStorageNotice("Local browser draft discarded.");
  }

  function useMyLocation() {
    setLocationStatus("");
    if (!("geolocation" in navigator)) {
      setLocationStatus("Geolocation is unavailable in this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const withLat: CreateRequestFormValues = {
          ...values,
          latitude: position.coords.latitude.toFixed(6),
        };
        const next: CreateRequestFormValues = {
          ...withLat,
          longitude: position.coords.longitude.toFixed(6),
        };
        setSessionValues(next);
        persistDraft(next);
        setLocationStatus(
          "Coordinates filled from your device. Edit or clear them before review if you prefer.",
        );
      },
      () => {
        setLocationStatus(
          "Location permission denied. Enter a place name manually instead.",
        );
      },
      { enableHighAccuracy: false, timeout: 10000 },
    );
  }

  function update<K extends keyof CreateRequestFormValues>(
    key: K,
    value: CreateRequestFormValues[K],
  ) {
    const next = { ...values, [key]: value };
    setSessionValues(next);
    persistDraft(next);
  }

  function handleReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    persistDraft(values);
    const result = validateCreateRequestForm(values);
    if (result.ok) {
      setErrors({});
      setReview(result.value);
    } else {
      setErrors(result.errors);
      setReview(null);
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
            Your draft is autosaved to this browser&apos;s localStorage and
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
        LOCAL BROWSER DRAFT means stored on this device only — not saved to
        Supabase, not funded on-chain, and not visible to anyone else.
        {storedDraft?.updatedAt
          ? ` Last saved ${formatDateTime(storedDraft.updatedAt)}.`
          : ""}
        {storageNotice ? ` ${storageNotice}` : ""}
      </p>
    </div>
  );

  if (review) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <h1 className="text-foreground text-2xl font-bold">
            {confirmedRequestId
              ? "Request funded on Stellar Testnet"
              : "Review your request"}
          </h1>
          <p className="text-muted mt-1 text-sm">
            {confirmedRequestId
              ? "Escrow funding was verified on-chain and your local browser draft has been cleared."
              : "Check all fields before funding. Creating & funding writes a row for your verified wallet to Supabase, asks Freighter to sign create_request on Stellar Testnet, and marks the request OPEN only after on-chain confirmation."}
          </p>
        </div>
        {!confirmedRequestId && draftBanner}
        <dl className="divide-border border-border bg-surface divide-y rounded-xl border px-5">
          {[
            ["Title", review.title],
            ["Question", review.question],
            ["Category", REQUEST_CATEGORY_LABELS[review.category]],
            ["Place", review.place_name],
            ["Location context", review.location_description ?? "—"],
            [
              "Coordinates",
              review.latitude !== null && review.longitude !== null
                ? `${review.latitude}, ${review.longitude}`
                : "Not shared",
            ],
            [
              "Radius",
              review.radius_meters ? `${review.radius_meters} m` : "—",
            ],
            ["Reward", formatXlm(review.reward_stroops)],
            ["Expires (UTC)", formatDateTime(review.expires_at)],
            ["Evidence guidance", review.evidence_guidance ?? "—"],
            ["Visibility", "Public"],
          ].map(([label, value]) => (
            <div key={label} className="grid gap-1 py-3 sm:grid-cols-3">
              <dt className="text-muted text-xs font-medium">{label}</dt>
              <dd className="text-foreground text-sm break-words sm:col-span-2">
                {value}
              </dd>
            </div>
          ))}
        </dl>
        {draftInput && (
          <FundingControls
            key={JSON.stringify(draftInput)}
            mode="draft"
            draft={draftInput}
            onFinished={handleFundingFinished}
          />
        )}
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => setReview(null)}
            className="border-border text-foreground hover:bg-surface rounded-md border px-4 py-2 text-sm font-semibold"
          >
            ← Back to edit
          </button>
          {!confirmedRequestId && (
            <button
              type="button"
              onClick={discardDraft}
              className="border-border text-muted hover:text-foreground rounded-md border px-4 py-2 text-sm font-medium"
            >
              Discard local draft
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-foreground text-2xl font-bold">Create a request</h1>
        <p className="text-muted mt-1 text-sm">
          Ask a specific, answerable question about the current state of a
          place. Rewards are integer stroops displayed as XLM.
        </p>
      </div>

      {draftBanner}

      <form
        onSubmit={handleReview}
        noValidate
        className="border-border bg-surface space-y-5 rounded-xl border p-5 sm:p-7"
      >
        <Field id="title" label="Title" error={errors.title}>
          <input
            id="title"
            name="title"
            required
            maxLength={120}
            value={values.title}
            onChange={(e) => update("title", e.target.value)}
            aria-invalid={Boolean(errors.title)}
            aria-describedby={describedBy("title", Boolean(errors.title))}
            placeholder="Is Sharma General Store open this evening?"
            className={INPUT_CLASS}
          />
        </Field>

        <Field id="question" label="Question" error={errors.question}>
          <textarea
            id="question"
            name="question"
            required
            rows={3}
            maxLength={500}
            value={values.question}
            onChange={(e) => update("question", e.target.value)}
            aria-invalid={Boolean(errors.question)}
            aria-describedby={describedBy("question", Boolean(errors.question))}
            placeholder="A specific yes/no or short-answer question someone nearby can check."
            className={INPUT_CLASS}
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="category" label="Category" error={errors.category}>
            <select
              id="category"
              name="category"
              value={values.category}
              onChange={(e) => update("category", e.target.value)}
              className={INPUT_CLASS}
            >
              {REQUEST_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {REQUEST_CATEGORY_LABELS[category]}
                </option>
              ))}
            </select>
          </Field>

          <Field id="place_name" label="Place name" error={errors.place_name}>
            <input
              id="place_name"
              name="place_name"
              required
              maxLength={160}
              value={values.place_name}
              onChange={(e) => update("place_name", e.target.value)}
              aria-invalid={Boolean(errors.place_name)}
              aria-describedby={describedBy(
                "place_name",
                Boolean(errors.place_name),
              )}
              placeholder="Hazratganj, Lucknow"
              className={INPUT_CLASS}
            />
          </Field>
        </div>

        <Field
          id="location_description"
          label="Location context (optional)"
          hint="Manual description is enough; no map or GPS required."
          error={errors.location_description}
        >
          <input
            id="location_description"
            name="location_description"
            maxLength={500}
            value={values.location_description}
            onChange={(e) => update("location_description", e.target.value)}
            aria-invalid={Boolean(errors.location_description)}
            aria-describedby={describedBy(
              "location_description",
              Boolean(errors.location_description),
              true,
            )}
            className={INPUT_CLASS}
          />
        </Field>

        <fieldset className="border-border space-y-3 rounded-lg border p-4">
          <legend className="text-foreground px-1 text-sm font-medium">
            Coordinates (optional)
          </legend>
          <p id="coords-hint" className="text-muted text-xs">
            Coordinates are optional. Manual place name entry above is always
            enough. Your browser only asks for device location if you press
            &ldquo;Use my location&rdquo; — never on page load.
          </p>
          <button
            type="button"
            onClick={useMyLocation}
            className="border-border text-foreground hover:bg-background rounded-md border px-3 py-1.5 text-xs font-semibold"
          >
            Use my location
          </button>
          {locationStatus && (
            <p role="status" aria-live="polite" className="text-muted text-xs">
              {locationStatus}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="latitude" label="Latitude" error={errors.latitude}>
              <input
                id="latitude"
                name="latitude"
                inputMode="decimal"
                value={values.latitude}
                onChange={(e) => update("latitude", e.target.value)}
                aria-invalid={Boolean(errors.latitude)}
                aria-describedby={describedBy(
                  "latitude",
                  Boolean(errors.latitude),
                )}
                className={INPUT_CLASS}
              />
            </Field>
            <Field id="longitude" label="Longitude" error={errors.longitude}>
              <input
                id="longitude"
                name="longitude"
                inputMode="decimal"
                value={values.longitude}
                onChange={(e) => update("longitude", e.target.value)}
                aria-invalid={Boolean(errors.longitude)}
                aria-describedby={describedBy(
                  "longitude",
                  Boolean(errors.longitude),
                )}
                className={INPUT_CLASS}
              />
            </Field>
          </div>
          <Field
            id="radius_meters"
            label="Radius in meters (optional)"
            error={errors.radius_meters}
          >
            <input
              id="radius_meters"
              name="radius_meters"
              inputMode="numeric"
              value={values.radius_meters}
              onChange={(e) => update("radius_meters", e.target.value)}
              aria-invalid={Boolean(errors.radius_meters)}
              aria-describedby={describedBy(
                "radius_meters",
                Boolean(errors.radius_meters),
              )}
              className={INPUT_CLASS}
            />
          </Field>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="reward_xlm"
            label="Reward (XLM)"
            hint="Stored as integer stroops (1 XLM = 10,000,000 stroops); never floating-point."
            error={errors.reward_xlm}
          >
            <input
              id="reward_xlm"
              name="reward_xlm"
              inputMode="decimal"
              required
              value={values.reward_xlm}
              onChange={(e) => update("reward_xlm", e.target.value)}
              aria-invalid={Boolean(errors.reward_xlm)}
              aria-describedby={describedBy(
                "reward_xlm",
                Boolean(errors.reward_xlm),
                true,
              )}
              className={INPUT_CLASS}
            />
          </Field>

          <Field
            id="expires_at_local"
            label="Expires at"
            hint="Future date/time, at most 30 days ahead."
            error={errors.expires_at_local}
          >
            <input
              id="expires_at_local"
              name="expires_at_local"
              type="datetime-local"
              required
              value={values.expires_at_local}
              onChange={(e) => update("expires_at_local", e.target.value)}
              aria-invalid={Boolean(errors.expires_at_local)}
              aria-describedby={describedBy(
                "expires_at_local",
                Boolean(errors.expires_at_local),
                true,
              )}
              className={INPUT_CLASS}
            />
          </Field>
        </div>

        <Field
          id="evidence_guidance"
          label="Evidence guidance (optional)"
          hint="Tell contributors what would be useful. Photos are optional and never prove authenticity."
          error={errors.evidence_guidance}
        >
          <textarea
            id="evidence_guidance"
            name="evidence_guidance"
            rows={2}
            maxLength={500}
            value={values.evidence_guidance}
            onChange={(e) => update("evidence_guidance", e.target.value)}
            aria-invalid={Boolean(errors.evidence_guidance)}
            aria-describedby={describedBy(
              "evidence_guidance",
              Boolean(errors.evidence_guidance),
              true,
            )}
            className={INPUT_CLASS}
          />
        </Field>

        <div className="border-border flex flex-wrap items-center gap-3 border-t pt-4">
          <button
            type="submit"
            className="bg-accent hover:bg-accent-strong rounded-md px-4 py-2 text-sm font-semibold text-white"
          >
            Review request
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
            href="/requests"
            className="text-muted hover:text-foreground text-sm font-medium"
          >
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}
