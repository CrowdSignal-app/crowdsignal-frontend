import type { CreateRequestFormValues } from "./validation";

export const CREATE_DRAFT_KEY = "crowdsignal.local-draft.v1.create-request";
export const SUBMISSION_DRAFT_PREFIX = "crowdsignal.local-draft.v1.submission.";
export const REVIEW_SELECTION_PREFIX =
  "crowdsignal.local-draft.v1.review-selection.";
export const FEED_FILTERS_KEY = "crowdsignal.local-draft.v1.feed-filters";
export const DASHBOARD_TAB_KEY = "crowdsignal.local-draft.v1.dashboard-tab";

export function submissionDraftKey(requestId: string): string {
  return `${SUBMISSION_DRAFT_PREFIX}${requestId}`;
}

export function reviewSelectionKey(requestId: string): string {
  return `${REVIEW_SELECTION_PREFIX}${requestId}`;
}

export interface CreateDraftRecord {
  version: 1;
  updatedAt: string;
  values: CreateRequestFormValues;
  inReview: boolean;
}

export interface SubmissionDraftRecord {
  version: 1;
  updatedAt: string;
  requestId: string;
  answer: string;
  explanation: string;
  additionalNote: string;
  locationShared: boolean;
  latitude: number | null;
  longitude: number | null;
  clientCapturedAt: string | null;
  photo: { name: string; type: string; size: number } | null;
}

export type FeedSort = "newest" | "reward" | "expiring";
export type FeedStatus =
  "all" | "OPEN" | "FUNDING_PENDING" | "EXPIRED" | "PAID";
export type FeedSource = "all" | "live" | "demo";

export interface FeedFilterPrefs {
  sort: FeedSort;
  status: FeedStatus;
  source: FeedSource;
  query: string;
}

export const DEFAULT_FEED_FILTERS: FeedFilterPrefs = {
  sort: "newest",
  status: "all",
  source: "all",
  query: "",
};

const CREATE_VALUE_KEYS: readonly (keyof CreateRequestFormValues)[] = [
  "title",
  "question",
  "category",
  "place_name",
  "location_description",
  "latitude",
  "longitude",
  "radius_meters",
  "reward_xlm",
  "expires_at_local",
  "evidence_guidance",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return (
    value === null || (typeof value === "number" && Number.isFinite(value))
  );
}

export function parseCreateDraft(raw: string | null): CreateDraftRecord | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== 1) return null;
    if (typeof parsed.updatedAt !== "string") return null;
    if (typeof parsed.inReview !== "boolean" || !isRecord(parsed.values)) {
      return null;
    }
    const v = parsed.values;
    if (!CREATE_VALUE_KEYS.every((key) => typeof v[key] === "string")) {
      return null;
    }
    const values: CreateRequestFormValues = {
      title: String(v.title),
      question: String(v.question),
      category: String(v.category),
      place_name: String(v.place_name),
      location_description: String(v.location_description),
      latitude: String(v.latitude),
      longitude: String(v.longitude),
      radius_meters: String(v.radius_meters),
      reward_xlm: String(v.reward_xlm),
      expires_at_local: String(v.expires_at_local),
      evidence_guidance: String(v.evidence_guidance),
    };
    return {
      version: 1,
      updatedAt: parsed.updatedAt,
      values,
      inReview: parsed.inReview,
    };
  } catch {
    return null;
  }
}

export function serializeCreateDraft(
  values: CreateRequestFormValues,
  inReview: boolean,
  updatedAt: string,
): string {
  const record: CreateDraftRecord = {
    version: 1,
    updatedAt,
    values,
    inReview,
  };
  return JSON.stringify(record);
}

export function hasCreateDraftContent(
  values: CreateRequestFormValues,
): boolean {
  return Boolean(
    values.title.trim() ||
    values.question.trim() ||
    values.place_name.trim() ||
    values.location_description.trim() ||
    values.evidence_guidance.trim() ||
    values.latitude.trim() ||
    values.longitude.trim() ||
    values.radius_meters.trim() ||
    values.expires_at_local.trim() ||
    values.category !== "shop_open" ||
    values.reward_xlm !== "10",
  );
}

export function parseSubmissionDraft(
  raw: string | null,
  expectedRequestId?: string,
): SubmissionDraftRecord | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== 1) return null;
    if (typeof parsed.updatedAt !== "string") return null;
    if (typeof parsed.requestId !== "string" || !parsed.requestId) return null;
    if (
      expectedRequestId !== undefined &&
      parsed.requestId !== expectedRequestId
    ) {
      return null;
    }
    if (
      typeof parsed.answer !== "string" ||
      typeof parsed.explanation !== "string" ||
      typeof parsed.additionalNote !== "string" ||
      typeof parsed.locationShared !== "boolean" ||
      !isNullableFiniteNumber(parsed.latitude) ||
      !isNullableFiniteNumber(parsed.longitude) ||
      !(
        parsed.clientCapturedAt === null ||
        typeof parsed.clientCapturedAt === "string"
      )
    ) {
      return null;
    }
    let photo: SubmissionDraftRecord["photo"] = null;
    if (parsed.photo !== null) {
      if (!isRecord(parsed.photo)) return null;
      if (
        typeof parsed.photo.name !== "string" ||
        typeof parsed.photo.type !== "string" ||
        typeof parsed.photo.size !== "number"
      ) {
        return null;
      }
      photo = {
        name: parsed.photo.name,
        type: parsed.photo.type,
        size: parsed.photo.size,
      };
    }
    const hasValidCoords =
      parsed.latitude !== null &&
      parsed.longitude !== null &&
      parsed.latitude >= -90 &&
      parsed.latitude <= 90 &&
      parsed.longitude >= -180 &&
      parsed.longitude <= 180;
    const locationShared = parsed.locationShared && hasValidCoords;
    return {
      version: 1,
      updatedAt: parsed.updatedAt,
      requestId: parsed.requestId,
      answer: parsed.answer,
      explanation: parsed.explanation,
      additionalNote: parsed.additionalNote,
      locationShared,
      latitude: locationShared ? parsed.latitude : null,
      longitude: locationShared ? parsed.longitude : null,
      clientCapturedAt: locationShared ? parsed.clientCapturedAt : null,
      photo,
    };
  } catch {
    return null;
  }
}

export function serializeSubmissionDraft(
  draft: Omit<SubmissionDraftRecord, "version" | "updatedAt">,
  updatedAt: string,
): string {
  const record: SubmissionDraftRecord = {
    version: 1,
    ...draft,
    updatedAt,
  };
  return JSON.stringify(record);
}

export function hasSubmissionDraftContent(
  draft: Pick<
    SubmissionDraftRecord,
    "answer" | "explanation" | "additionalNote" | "locationShared" | "photo"
  >,
): boolean {
  return Boolean(
    draft.answer.trim() ||
    draft.explanation.trim() ||
    draft.additionalNote.trim() ||
    draft.locationShared ||
    draft.photo,
  );
}

export function parseFeedFilters(raw: string | null): FeedFilterPrefs {
  if (!raw) return DEFAULT_FEED_FILTERS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return DEFAULT_FEED_FILTERS;
    const sort: FeedSort =
      parsed.sort === "reward" || parsed.sort === "expiring"
        ? parsed.sort
        : "newest";
    const status: FeedStatus =
      parsed.status === "OPEN" ||
      parsed.status === "FUNDING_PENDING" ||
      parsed.status === "EXPIRED" ||
      parsed.status === "PAID"
        ? parsed.status
        : "all";
    const source: FeedSource =
      parsed.source === "live" || parsed.source === "demo"
        ? parsed.source
        : "all";
    const query = typeof parsed.query === "string" ? parsed.query : "";
    return { sort, status, source, query };
  } catch {
    return DEFAULT_FEED_FILTERS;
  }
}

export function readStorage(
  key: string,
  kind: "local" | "session" = "local",
): string | null {
  if (typeof window === "undefined") return null;
  try {
    return kind === "local"
      ? window.localStorage.getItem(key)
      : window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(
  key: string,
  value: string,
  kind: "local" | "session" = "local",
): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (kind === "local") {
      window.localStorage.setItem(key, value);
    } else {
      window.sessionStorage.setItem(key, value);
    }
    return true;
  } catch {
    return false;
  }
}

export function removeStorage(
  key: string,
  kind: "local" | "session" = "local",
): void {
  if (typeof window === "undefined") return;
  try {
    if (kind === "local") {
      window.localStorage.removeItem(key);
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access failures; form state remains in memory.
  }
}

const DB_NAME = "crowdsignal-local-drafts-v1";
const STORE_NAME = "draft-photos";

function openDraftDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !("indexedDB" in window)) {
      resolve(null);
      return;
    }
    try {
      const request = window.indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveDraftPhoto(
  key: string,
  file: File,
): Promise<boolean> {
  const db = await openDraftDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(
        {
          blob: file,
          name: file.name,
          type: file.type,
          lastModified: file.lastModified,
        },
        key,
      );
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadDraftPhoto(key: string): Promise<File | null> {
  const db = await openDraftDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const request = tx.objectStore(STORE_NAME).get(key);
      request.onsuccess = () => {
        const value: unknown = request.result;
        if (
          typeof value === "object" &&
          value !== null &&
          "blob" in value &&
          value.blob instanceof Blob &&
          "name" in value &&
          typeof value.name === "string"
        ) {
          const type =
            "type" in value && typeof value.type === "string"
              ? value.type
              : value.blob.type;
          const lastModified =
            "lastModified" in value && typeof value.lastModified === "number"
              ? value.lastModified
              : 0;
          resolve(new File([value.blob], value.name, { type, lastModified }));
        } else {
          resolve(null);
        }
      };
      request.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function deleteDraftPhoto(key: string): Promise<void> {
  const db = await openDraftDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
