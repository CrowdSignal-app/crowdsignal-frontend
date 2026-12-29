import type { CanonicalMetadata } from "../metadata";
import { computeMetadataHash } from "../metadata";
import { MAX_REWARD_STROOPS } from "../format";
import { isUuid } from "../ids";
import {
  REQUEST_STATUSES,
  type RequestCategory,
  type RequestStatus,
} from "../types";
import { MAX_EXPIRY_DURATION_SECONDS, REQUEST_CATEGORIES } from "../validation";
import { TESTNET_NETWORK_PASSPHRASE } from "../wallet/constants";

export const NATIVE_XLM_SAC_TESTNET =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
export const ESCROW_FUNDING_PREPARE_PATH = "/api/escrow/funding/prepare";
export const ESCROW_FUNDING_SYNC_PATH = "/api/escrow/funding/sync";
export const STELLAR_EXPERT_TESTNET_BASE =
  "https://stellar.expert/explorer/testnet";
export const FUNDING_TX_TIMEOUT_SECONDS = 180;
export const TX_NOT_FOUND_GRACE_SECONDS = 210;
export const SYNC_POLL_INTERVAL_MS = 3000;
export const SYNC_MAX_POLLS = 30;

const CONTRACT_ID_RE = /^C[A-Z2-7]{55}$/;
const WALLET_ADDRESS_RE = /^G[A-Z2-7]{55}$/;
const HEX_64_RE = /^[0-9a-fA-F]{64}$/;

export type FundingErrorCode =
  | "invalid_request"
  | "invalid_json"
  | "payload_too_large"
  | "invalid_draft"
  | "invalid_request_id"
  | "invalid_tx_hash"
  | "unauthorized"
  | "session_expired"
  | "forbidden"
  | "not_found"
  | "contract_not_configured"
  | "wallet_account_unfunded"
  | "already_funded_on_chain"
  | "funding_in_progress"
  | "expired_unfunded"
  | "reconciliation_required"
  | "tx_hash_conflict"
  | "chain_read_failed"
  | "prepare_failed"
  | "persistence_error"
  | "server_misconfigured"
  | "network_unreachable"
  | "signing_failed"
  | "wrong_network";

export class FundingError extends Error {
  readonly status: number;
  readonly code: FundingErrorCode;
  readonly requestId?: string;

  constructor(
    status: number,
    code: FundingErrorCode,
    message: string,
    options?: { requestId?: string },
  ) {
    super(message);
    this.name = "FundingError";
    this.status = status;
    this.code = code;
    this.requestId = options?.requestId;
  }
}

export function isContractId(value: unknown): value is string {
  return typeof value === "string" && CONTRACT_ID_RE.test(value);
}

export function isStellarAccountId(value: unknown): value is string {
  return typeof value === "string" && WALLET_ADDRESS_RE.test(value);
}

export function isTxHash(value: unknown): value is string {
  return typeof value === "string" && HEX_64_RE.test(value);
}

export function isChainRequestId(value: unknown): value is string {
  return (
    typeof value === "string" && HEX_64_RE.test(value) && !/^0{64}$/.test(value)
  );
}

export function getEscrowContractIdFromEnv(
  raw: string | undefined = process.env.NEXT_PUBLIC_ESCROW_CONTRACT_ID,
): string | null {
  const trimmed = raw?.trim() || "";
  return isContractId(trimmed) ? trimmed : null;
}

export function txExplorerUrl(txHash: unknown): string | null {
  return isTxHash(txHash)
    ? `${STELLAR_EXPERT_TESTNET_BASE}/tx/${txHash.toLowerCase()}`
    : null;
}

export function contractExplorerUrl(contractId: unknown): string | null {
  return isContractId(contractId)
    ? `${STELLAR_EXPERT_TESTNET_BASE}/contract/${contractId}`
    : null;
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export function hexToBytes(hex: string): Uint8Array {
  if (!HEX_64_RE.test(hex)) throw new Error("Expected 64-character hex string");
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function generateChainRequestIdHex(): string {
  const bytes = new Uint8Array(32);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    crypto.getRandomValues(bytes);
    const hex = toHex(bytes);
    if (!/^0{64}$/.test(hex)) return hex;
  }
  throw new Error("Unable to generate non-zero chain_request_id");
}

export function expiresAtUnixSeconds(iso: unknown): number | null {
  if (typeof iso !== "string") return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.floor(ms / 1000);
}

export interface FundingDraftInput {
  title: string;
  question: string;
  category: string;
  place_name: string;
  location_description: string | null;
  latitude: number | null;
  longitude: number | null;
  radius_meters: number | null;
  reward_stroops: string;
  expires_at: string;
  evidence_guidance: string | null;
}

export interface ValidatedFundingDraft {
  title: string;
  question: string;
  category: RequestCategory;
  place_name: string;
  location_description: string | null;
  latitude: number | null;
  longitude: number | null;
  radius_meters: number | null;
  reward_stroops: string;
  rewardStroopsBigInt: bigint;
  expires_at: string;
  expiresAtUnixSeconds: number;
  evidence_guidance: string | null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalTrimmedText(
  value: unknown,
  maxLength: number,
  field: string,
): { ok: true; value: string | null } | { ok: false; message: string } {
  if (value === null || value === undefined || value === "") {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return { ok: false, message: `${field} must be text or null.` };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return { ok: true, value: null };
  if (trimmed.length > maxLength) {
    return {
      ok: false,
      message: `${field} must be at most ${maxLength} characters.`,
    };
  }
  return { ok: true, value: trimmed };
}

export function validateFundingDraft(
  input: unknown,
  nowUnixSeconds: number = Math.floor(Date.now() / 1000),
): { ok: true; value: ValidatedFundingDraft } | { ok: false; message: string } {
  if (!isPlainRecord(input)) {
    return { ok: false, message: "draft must be an object." };
  }

  const title = typeof input.title === "string" ? input.title.trim() : "";
  const question =
    typeof input.question === "string" ? input.question.trim() : "";
  const placeName =
    typeof input.place_name === "string" ? input.place_name.trim() : "";

  if (title.length < 3 || title.length > 120) {
    return { ok: false, message: "Title must be 3–120 characters." };
  }
  if (question.length < 5 || question.length > 500) {
    return { ok: false, message: "Question must be 5–500 characters." };
  }
  const category = REQUEST_CATEGORIES.find((item) => item === input.category);
  if (!category) {
    return { ok: false, message: "Choose a valid category." };
  }
  if (placeName.length < 2 || placeName.length > 160) {
    return { ok: false, message: "Place name must be 2–160 characters." };
  }

  const location = optionalTrimmedText(
    input.location_description,
    500,
    "Location description",
  );
  if (!location.ok) return location;
  const guidance = optionalTrimmedText(
    input.evidence_guidance,
    500,
    "Evidence guidance",
  );
  if (!guidance.ok) return guidance;

  const lat = input.latitude;
  const lon = input.longitude;
  let latitude: number | null = null;
  let longitude: number | null = null;
  if (
    (lat !== null && lat !== undefined) ||
    (lon !== null && lon !== undefined)
  ) {
    if (
      typeof lat !== "number" ||
      typeof lon !== "number" ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      return {
        ok: false,
        message:
          "Latitude and longitude must both be numbers within valid ranges, or both null.",
      };
    }
    latitude = lat;
    longitude = lon;
  }

  let radiusMeters: number | null = null;
  if (input.radius_meters !== null && input.radius_meters !== undefined) {
    const radius = input.radius_meters;
    if (
      typeof radius !== "number" ||
      !Number.isInteger(radius) ||
      radius < 1 ||
      radius > 50000
    ) {
      return {
        ok: false,
        message: "radius_meters must be an integer from 1 to 50000, or null.",
      };
    }
    radiusMeters = radius;
  }

  const rewardRaw =
    typeof input.reward_stroops === "string" ||
    typeof input.reward_stroops === "number"
      ? String(input.reward_stroops).trim()
      : "";
  if (!/^\d{1,14}$/.test(rewardRaw)) {
    return {
      ok: false,
      message: "reward_stroops must be a positive integer stroop string.",
    };
  }
  const rewardBig = BigInt(rewardRaw);
  if (rewardBig <= 0n || rewardBig > MAX_REWARD_STROOPS) {
    return {
      ok: false,
      message: "Reward must be greater than 0 and at most 1,000,000 XLM.",
    };
  }

  const expiresIso =
    typeof input.expires_at === "string" ? input.expires_at : "";
  const expiresMs = expiresIso ? Date.parse(expiresIso) : Number.NaN;
  if (!Number.isFinite(expiresMs) || expiresMs < 0) {
    return { ok: false, message: "expires_at must be a valid ISO timestamp." };
  }
  const expiresUnix = Math.floor(expiresMs / 1000);
  if (
    expiresUnix <= nowUnixSeconds ||
    expiresUnix > nowUnixSeconds + MAX_EXPIRY_DURATION_SECONDS
  ) {
    return {
      ok: false,
      message:
        "expires_at must be in the future and within 30 days of chain/server time.",
    };
  }

  return {
    ok: true,
    value: {
      title,
      question,
      category,
      place_name: placeName,
      location_description: location.value,
      latitude,
      longitude,
      radius_meters: radiusMeters,
      reward_stroops: rewardBig.toString(),
      rewardStroopsBigInt: rewardBig,
      expires_at: new Date(expiresUnix * 1000).toISOString(),
      expiresAtUnixSeconds: expiresUnix,
      evidence_guidance: guidance.value,
    },
  };
}

export function draftInputFromValidatedForm(validated: {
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
}): FundingDraftInput {
  return {
    title: validated.title,
    question: validated.question,
    category: validated.category,
    place_name: validated.place_name,
    location_description: validated.location_description,
    latitude: validated.latitude,
    longitude: validated.longitude,
    radius_meters: validated.radius_meters,
    reward_stroops: validated.reward_stroops.toString(),
    expires_at: validated.expires_at,
    evidence_guidance: validated.evidence_guidance,
  };
}

export interface MetadataSourceFields {
  chain_request_id: string;
  title: string;
  question: string;
  category: string;
  place_name: string;
  location_description: string | null;
  latitude: number | null;
  longitude: number | null;
  radius_meters: number | null;
  evidence_guidance: string | null;
  reward_stroops: string | number | bigint;
  expires_at: string;
}

export function buildCanonicalMetadataFromFields(
  fields: MetadataSourceFields,
): CanonicalMetadata {
  const expiresUnix = expiresAtUnixSeconds(fields.expires_at);
  if (expiresUnix === null) {
    throw new Error("Invalid expires_at on request metadata");
  }
  return {
    schema_version: 1,
    chain_request_id: fields.chain_request_id,
    title: fields.title,
    question: fields.question,
    category: fields.category,
    place_name: fields.place_name,
    visibility: "public",
    location_description: fields.location_description,
    latitude: fields.latitude,
    longitude: fields.longitude,
    radius_meters: fields.radius_meters,
    evidence_guidance: fields.evidence_guidance,
    reward_stroops: BigInt(String(fields.reward_stroops)),
    expires_at: expiresUnix,
  };
}

export async function computeRowMetadataHash(
  fields: MetadataSourceFields,
): Promise<string> {
  return computeMetadataHash(buildCanonicalMetadataFromFields(fields));
}

export interface StoredRequestSnapshotInput extends MetadataSourceFields {
  id: string;
  metadata_hash: string;
  requester_wallet: string;
  status: string;
  contract_id: string | null;
  funding_tx_hash: string | null;
  payout_tx_hash?: string | null;
  refund_tx_hash?: string | null;
  selected_submission_id?: string | null;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FundingRowSnapshot {
  id: string;
  chain_request_id: string;
  requester_wallet: string;
  title: string;
  reward_stroops: string;
  expires_at: string;
  metadata_hash: string;
  status: RequestStatus;
  contract_id: string | null;
  funding_tx_hash: string | null;
  payout_tx_hash: string | null;
  refund_tx_hash: string | null;
  selected_submission_id: string | null;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
}

export function toFundingRowSnapshot(
  row: StoredRequestSnapshotInput,
): FundingRowSnapshot {
  const status = REQUEST_STATUSES.includes(row.status as RequestStatus)
    ? (row.status as RequestStatus)
    : "RECONCILIATION_REQUIRED";
  return {
    id: row.id,
    chain_request_id: row.chain_request_id,
    requester_wallet: row.requester_wallet,
    title: row.title,
    reward_stroops: BigInt(String(row.reward_stroops)).toString(),
    expires_at: new Date(Date.parse(row.expires_at)).toISOString(),
    metadata_hash: row.metadata_hash,
    status,
    contract_id: row.contract_id,
    funding_tx_hash: row.funding_tx_hash,
    payout_tx_hash: row.payout_tx_hash ?? null,
    refund_tx_hash: row.refund_tx_hash ?? null,
    selected_submission_id: row.selected_submission_id ?? null,
    last_synced_at: row.last_synced_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export type ChainEscrowStatus =
  "FUNDED" | "SETTLED_OTHER" | "NOT_CREATED" | "MISMATCH";

export type FundingSyncOutcome =
  | "confirmed"
  | "pending"
  | "ready_to_sign"
  | "failed"
  | "cancelled"
  | "reconciliation_required";

export interface FundingSyncResult {
  outcome: FundingSyncOutcome;
  chainEscrowStatus: ChainEscrowStatus;
  request: FundingRowSnapshot;
  submittedTxHash: string | null;
  confirmedTxHash: string | null;
  confirmedLedger: number | null;
  contractTokenBalanceStroops: string | null;
  message: string;
  retryable: boolean;
}

export interface FundingPrepareResult {
  mode: "sign_required" | "already_confirmed";
  request: FundingRowSnapshot;
  unsigned_xdr: string | null;
  network_passphrase: string;
  contract_id: string;
  estimated_fee_stroops: string | null;
  message: string;
}

export interface CreateRequestTxExpectation {
  sourceAddress: string;
  contractId: string;
  chainRequestId: string;
  rewardStroops: bigint;
  expiresAtUnixSeconds: number;
  metadataHashHex: string;
}

export function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim() ?? "";
  return token.length > 0 && token.length <= 8192 ? token : null;
}

export function isRequestUuid(value: unknown): value is string {
  return typeof value === "string" && isUuid(value);
}

export function isTestnetPassphraseExact(value: unknown): boolean {
  return value === TESTNET_NETWORK_PASSPHRASE;
}
