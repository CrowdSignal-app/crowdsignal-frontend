import type { RequestCategory, RequestStatus } from "../types";
import type { MetadataSourceFields } from "./shared";

export interface StoredRequestRow extends MetadataSourceFields {
  id: string;
  question: string;
  category: RequestCategory;
  requester_wallet: string;
  reward_stroops: string | number;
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

export type NewStoredRequestValues = {
  chain_request_id: string;
  requester_wallet: string;
  title: string;
  question: string;
  category: RequestCategory;
  place_name: string;
  location_description: string | null;
  latitude: number | null;
  longitude: number | null;
  radius_meters: number | null;
  evidence_guidance: string | null;
  reward_stroops: number;
  expires_at: string;
  metadata_hash: string;
  status: RequestStatus;
  contract_id: string | null;
  funding_tx_hash: string | null;
  last_synced_at: string | null;
};

export type StoredRequestPatch = Partial<
  Pick<
    StoredRequestRow,
    | "status"
    | "contract_id"
    | "funding_tx_hash"
    | "payout_tx_hash"
    | "refund_tx_hash"
    | "last_synced_at"
  >
> & {
  selected_submission_id?: string | null;
};

export type ChainTransactionStatus =
  "SUBMITTED" | "CONFIRMED" | "FAILED" | "UNKNOWN";

export interface StoredChainTransaction {
  id: string;
  request_id: string;
  operation: "FUND" | "PAYOUT" | "REFUND";
  tx_hash: string;
  status: ChainTransactionStatus;
  ledger: number | null;
  error_message: string | null;
  created_at: string;
}

export interface UpsertFundTransactionInput {
  request_id: string;
  tx_hash: string;
  status: ChainTransactionStatus;
  operation?: "FUND" | "PAYOUT" | "REFUND";
  ledger?: number | null;
  error_message?: string | null;
}

export interface EscrowFundingStore {
  findRequestById(id: string): Promise<StoredRequestRow | null>;
  insertRequest(values: NewStoredRequestValues): Promise<StoredRequestRow>;
  updateRequest(
    id: string,
    patch: StoredRequestPatch,
  ): Promise<StoredRequestRow | null>;
  listFundTransactions(requestUuid: string): Promise<StoredChainTransaction[]>;
  upsertFundTransaction(
    values: UpsertFundTransactionInput,
  ): Promise<StoredChainTransaction>;
}
