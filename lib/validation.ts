import { parseXlmToStroops } from "./format";
import type { RequestCategory } from "./types";

export const MAX_EVIDENCE_BYTES = 5_242_880;
export const ALLOWED_EVIDENCE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export const REQUEST_CATEGORIES: readonly RequestCategory[] = [
  "shop_open",
  "road_access",
  "service_counter",
  "item_availability",
  "other",
];
export const MAX_EXPIRY_DURATION_SECONDS = 2_592_000;

export interface CreateRequestFormValues {
  title: string;
  question: string;
  category: string;
  place_name: string;
  location_description: string;
  latitude: string;
  longitude: string;
  radius_meters: string;
  reward_xlm: string;
  expires_at_local: string;
  evidence_guidance: string;
}

export interface ValidatedCreateRequest {
  title: string;
  question: string;
  category: RequestCategory;
  place_name: string;
  location_description: string | null;
  latitude: number | null;
  longitude: number | null;
  radius_meters: number | null;
  reward_stroops: bigint;
  expires_at: string;
  evidence_guidance: string | null;
  visibility: "public";
}

export type ValidationResult<T> =
  { ok: true; value: T } | { ok: false; errors: Record<string, string> };

export function validateCreateRequestForm(
  values: CreateRequestFormValues,
  now: Date = new Date(),
): ValidationResult<ValidatedCreateRequest> {
  const errors: Record<string, string> = {};
  const title = values.title.trim();
  const question = values.question.trim();
  const placeName = values.place_name.trim();
  const locationDescription = values.location_description.trim();
  const evidenceGuidance = values.evidence_guidance.trim();

  if (title.length < 3 || title.length > 120)
    errors.title = "Use 3–120 characters.";
  if (question.length < 5 || question.length > 500)
    errors.question = "Use 5–500 characters.";
  if (!REQUEST_CATEGORIES.includes(values.category as RequestCategory))
    errors.category = "Choose a category.";
  if (placeName.length < 2 || placeName.length > 160)
    errors.place_name = "Use 2–160 characters.";
  if (locationDescription.length > 500)
    errors.location_description = "Use at most 500 characters.";
  if (evidenceGuidance.length > 500)
    errors.evidence_guidance = "Use at most 500 characters.";

  const hasLatitude = values.latitude.trim() !== "";
  const hasLongitude = values.longitude.trim() !== "";
  if (hasLatitude !== hasLongitude) {
    errors.latitude = "Provide both latitude and longitude, or neither.";
  } else if (hasLatitude && hasLongitude) {
    const lat = Number(values.latitude);
    const lon = Number(values.longitude);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90)
      errors.latitude = "Latitude must be between -90 and 90.";
    if (!Number.isFinite(lon) || lon < -180 || lon > 180)
      errors.longitude = "Longitude must be between -180 and 180.";
  }
  if (values.radius_meters.trim() !== "") {
    const radius = Number(values.radius_meters);
    if (!Number.isInteger(radius) || radius < 1 || radius > 50000)
      errors.radius_meters = "Radius must be a whole number from 1 to 50000 m.";
  }

  const rewardStroops = parseXlmToStroops(values.reward_xlm);
  if (rewardStroops === null)
    errors.reward_xlm =
      "Enter a positive XLM amount (max 1,000,000 XLM, 7 decimals).";

  const expiresMs = values.expires_at_local
    ? Date.parse(values.expires_at_local)
    : Number.NaN;
  if (!Number.isFinite(expiresMs)) {
    errors.expires_at_local = "Choose a valid expiry date and time.";
  } else {
    const deltaSeconds =
      Math.floor(expiresMs / 1000) - Math.floor(now.getTime() / 1000);
    if (deltaSeconds <= 0 || deltaSeconds > MAX_EXPIRY_DURATION_SECONDS)
      errors.expires_at_local =
        "Expiry must be in the future and within 30 days.";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: {
      title,
      question,
      category: values.category as RequestCategory,
      place_name: placeName,
      location_description: locationDescription || null,
      latitude: hasLatitude ? Number(values.latitude) : null,
      longitude: hasLongitude ? Number(values.longitude) : null,
      radius_meters:
        values.radius_meters.trim() !== ""
          ? Number(values.radius_meters)
          : null,
      reward_stroops: rewardStroops!,
      expires_at: new Date(expiresMs).toISOString(),
      evidence_guidance: evidenceGuidance || null,
      visibility: "public",
    },
  };
}

const EXTENSIONS_BY_MIME: Record<string, readonly string[]> = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
};

export function hasAllowedImageExtension(
  fileName: string,
  mimeType: string,
): boolean {
  const allowed = EXTENSIONS_BY_MIME[mimeType];
  if (!allowed || typeof fileName !== "string") return false;
  const lower = fileName.toLowerCase();
  return allowed.some((ext) => lower.endsWith(ext));
}

export function isAllowedImageSignature(
  bytes: Uint8Array,
  mimeType: string,
): boolean {
  if (mimeType === "image/jpeg") {
    return (
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    );
  }
  if (mimeType === "image/png") {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return bytes.length >= 8 && signature.every((byte, i) => bytes[i] === byte);
  }
  if (mimeType === "image/webp") {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return false;
}

export async function validateImageFile(file: File): Promise<string | null> {
  if (!(ALLOWED_EVIDENCE_MIME_TYPES as readonly string[]).includes(file.type))
    return "Only JPEG, PNG, or WebP images are allowed.";
  if (!hasAllowedImageExtension(file.name, file.type))
    return "File extension must match the image type (.jpg/.jpeg, .png, .webp).";
  if (
    !Number.isInteger(file.size) ||
    file.size <= 0 ||
    file.size > MAX_EVIDENCE_BYTES
  )
    return "Image must be between 1 byte and 5 MB.";
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (!isAllowedImageSignature(header, file.type))
    return "File contents do not match a valid JPEG, PNG, or WebP signature.";
  return null;
}

export interface SubmissionFormValues {
  answer: string;
  explanation: string;
  additional_note: string;
  location_shared: boolean;
  latitude: number | null;
  longitude: number | null;
  client_captured_at: string | null;
  file: File | null;
}

export interface ValidatedSubmission {
  answer: string;
  explanation: string;
  additional_note: string | null;
  location_shared: boolean;
  latitude: number | null;
  longitude: number | null;
  client_captured_at: string | null;
  file: File | null;
}

export function validateSubmissionForm(
  values: SubmissionFormValues,
): ValidationResult<ValidatedSubmission> {
  const errors: Record<string, string> = {};
  const answer = values.answer.trim();
  const explanation = values.explanation.trim();
  const additionalNote = values.additional_note.trim();

  if (answer.length < 1 || answer.length > 300)
    errors.answer = "Use 1–300 characters.";
  if (explanation.length < 5 || explanation.length > 1500)
    errors.explanation = "Use 5–1500 characters.";
  if (additionalNote.length > 500)
    errors.additional_note = "Use at most 500 characters.";

  if (values.file) {
    if (
      !(ALLOWED_EVIDENCE_MIME_TYPES as readonly string[]).includes(
        values.file.type,
      )
    )
      errors.file = "Only JPEG, PNG, or WebP images are allowed.";
    else if (!hasAllowedImageExtension(values.file.name, values.file.type))
      errors.file =
        "File extension must match the image type (.jpg/.jpeg, .png, .webp).";
    else if (values.file.size <= 0 || values.file.size > MAX_EVIDENCE_BYTES)
      errors.file = "Image must be between 1 byte and 5 MB.";
  }

  if (values.location_shared) {
    if (
      values.latitude === null ||
      values.longitude === null ||
      !Number.isFinite(values.latitude) ||
      !Number.isFinite(values.longitude) ||
      values.latitude < -90 ||
      values.latitude > 90 ||
      values.longitude < -180 ||
      values.longitude > 180
    )
      errors.location = "Shared location must include valid coordinates.";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      answer,
      explanation,
      additional_note: additionalNote || null,
      location_shared: values.location_shared,
      latitude: values.location_shared ? values.latitude : null,
      longitude: values.location_shared ? values.longitude : null,
      client_captured_at: values.location_shared
        ? values.client_captured_at
        : null,
      file: values.file,
    },
  };
}

export function isValidStellarAddress(value: string): boolean {
  return /^G[A-Z2-7]{55}$/.test(value);
}
