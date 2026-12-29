import { isUuid } from "../ids";
import { isContractId, isStellarAccountId, isTxHash } from "../funding/shared";

export const ESCROW_SETTLEMENT_PREPARE_PATH = "/api/escrow/settlement/prepare";
export const ESCROW_SETTLEMENT_SYNC_PATH = "/api/escrow/settlement/sync";
export const SETTLEMENT_TX_TIMEOUT_SECONDS = 180;
export const SETTLEMENT_TX_NOT_FOUND_GRACE_SECONDS = 210;
export const SETTLEMENT_SYNC_POLL_INTERVAL_MS = 3000;
export const SETTLEMENT_SYNC_MAX_POLLS = 30;

export type SettlementAction = "PAYOUT" | "REFUND";

export type SettlementErrorCode =
  | "invalid_request"
  | "invalid_json"
  | "payload_too_large"
  | "invalid_request_id"
  | "invalid_submission_id"
  | "invalid_tx_hash"
  | "unauthorized"
  | "session_expired"
  | "forbidden"
  | "not_found"
  | "contract_not_configured"
  | "reconciliation_required"
  | "settlement_in_progress"
  | "already_settled"
  | "expired_unpaid"
  | "not_expired"
  | "wrong_contributor"
  | "tx_hash_conflict"
  | "chain_read_failed"
  | "prepare_failed"
  | "persistence_error"
  | "network_unreachable"
  | "signing_failed"
  | "wrong_network";

export class SettlementError extends Error {
  readonly status: number;
  readonly code: SettlementErrorCode;
  readonly requestId?: string;

  constructor(
    status: number,
    code: SettlementErrorCode,
    message: string,
    options?: { requestId?: string },
  ) {
    super(message);
    this.name = "SettlementError";
    this.status = status;
    this.code = code;
    this.requestId = options?.requestId;
  }
}

export function isSettlementAction(value: unknown): value is SettlementAction {
  return value === "PAYOUT" || value === "REFUND";
}

export function isUuidString(value: unknown): value is string {
  return typeof value === "string" && isUuid(value);
}

export function isSettlementHash(value: unknown): value is string {
  return isTxHash(value);
}

export function isSettlementContract(value: unknown): value is string {
  return isContractId(value);
}

export function isSettlementAccount(value: unknown): value is string {
  return isStellarAccountId(value);
}

export interface SettlementRowSnapshot {
  id: string;
  chain_request_id: string;
  requester_wallet: string;
  title: string;
  reward_stroops: string;
  expires_at: string;
  metadata_hash: string;
  status: string;
  contract_id: string | null;
  funding_tx_hash: string | null;
  payout_tx_hash: string | null;
  refund_tx_hash: string | null;
  selected_submission_id: string | null;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
}

export type SettlementOutcome =
  | "confirmed"
  | "pending"
  | "ready_to_sign"
  | "failed"
  | "cancelled"
  | "reconciliation_required";

export interface SettlementSyncResult {
  outcome: SettlementOutcome;
  action: SettlementAction;
  chainEscrowStatus:
    "FUNDED" | "PAID" | "REFUNDED" | "NOT_CREATED" | "MISMATCH";
  request: SettlementRowSnapshot;
  submittedTxHash: string | null;
  confirmedTxHash: string | null;
  confirmedLedger: number | null;
  contributor: string | null;
  message: string;
  retryable: boolean;
}

export interface SettlementPrepareResult {
  mode: "sign_required" | "already_settled";
  action: SettlementAction;
  request: SettlementRowSnapshot;
  unsigned_xdr: string | null;
  network_passphrase: string;
  contract_id: string;
  contributor: string | null;
  estimated_fee_stroops: string | null;
  message: string;
}

export interface PayoutExpectation {
  sourceAddress: string;
  contractId: string;
  chainRequestId: string;
  contributor: string;
}

export interface RefundExpectation {
  sourceAddress: string;
  contractId: string;
  chainRequestId: string;
}

export const KNOWN_SETTLEMENT_CODES: ReadonlySet<string> =
  new Set<SettlementErrorCode>([
    "invalid_request",
    "invalid_json",
    "payload_too_large",
    "invalid_request_id",
    "invalid_submission_id",
    "invalid_tx_hash",
    "unauthorized",
    "session_expired",
    "forbidden",
    "not_found",
    "contract_not_configured",
    "reconciliation_required",
    "settlement_in_progress",
    "already_settled",
    "expired_unpaid",
    "not_expired",
    "wrong_contributor",
    "tx_hash_conflict",
    "chain_read_failed",
    "prepare_failed",
    "persistence_error",
    "network_unreachable",
    "signing_failed",
    "wrong_network",
  ]);
