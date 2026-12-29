import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { RequestCategory, RequestStatus } from "../../types";
import { getServerWalletSecrets } from "../../wallet/server/supabase-admin";
import { FundingError, type MetadataSourceFields } from "../shared";
import type {
  ChainTransactionStatus,
  EscrowFundingStore,
  NewStoredRequestValues,
  StoredChainTransaction,
  StoredRequestPatch,
  StoredRequestRow,
  UpsertFundTransactionInput,
} from "../store-types";

type EscrowRequestDbRow = Omit<MetadataSourceFields, "reward_stroops"> & {
  id: string;
  question: string;
  category: string;
  requester_wallet: string;
  reward_stroops: number | string;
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
};

type EscrowRequestDbInsert = {
  chain_request_id: string;
  requester_wallet: string;
  title: string;
  question: string;
  category: string;
  place_name: string;
  location_description: string | null;
  latitude: number | null;
  longitude: number | null;
  radius_meters: number | null;
  evidence_guidance: string | null;
  reward_stroops: number | string;
  expires_at: string;
  metadata_hash: string;
  status?: string;
  contract_id?: string | null;
  funding_tx_hash?: string | null;
  payout_tx_hash?: string | null;
  refund_tx_hash?: string | null;
  selected_submission_id?: string | null;
  last_synced_at?: string | null;
};

type EscrowRequestDbUpdate = Partial<EscrowRequestDbInsert>;

type ChainTransactionDbRow = {
  id: string;
  request_id: string;
  operation: string;
  tx_hash: string;
  status: string;
  ledger: number | string | null;
  error_message: string | null;
  created_at: string;
};

type ChainTransactionDbInsert = {
  request_id: string;
  operation: "FUND" | "PAYOUT" | "REFUND";
  tx_hash: string;
  status: string;
  ledger?: number | null;
  error_message?: string | null;
};

type ChainTransactionDbUpdate = {
  status?: string;
  ledger?: number | null;
  error_message?: string | null;
};

type FundingDatabase = {
  public: {
    Tables: {
      requests: {
        Row: EscrowRequestDbRow;
        Insert: EscrowRequestDbInsert;
        Update: EscrowRequestDbUpdate;
        Relationships: [];
      };
      chain_transactions: {
        Row: ChainTransactionDbRow;
        Insert: ChainTransactionDbInsert;
        Update: ChainTransactionDbUpdate;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
  };
};

const REQUEST_SELECT =
  "id, chain_request_id, requester_wallet, title, question, category, place_name, location_description, latitude, longitude, radius_meters, evidence_guidance, reward_stroops, expires_at, metadata_hash, status, contract_id, funding_tx_hash, payout_tx_hash, refund_tx_hash, selected_submission_id, last_synced_at, created_at, updated_at";

const CHAIN_TX_SELECT =
  "id, request_id, operation, tx_hash, status, ledger, error_message, created_at";

function toStoredRequestRow(row: EscrowRequestDbRow): StoredRequestRow {
  return {
    id: row.id,
    chain_request_id: row.chain_request_id,
    requester_wallet: row.requester_wallet,
    title: row.title,
    question: row.question,
    category: row.category as RequestCategory,
    place_name: row.place_name,
    location_description: row.location_description,
    latitude: row.latitude,
    longitude: row.longitude,
    radius_meters: row.radius_meters,
    evidence_guidance: row.evidence_guidance,
    reward_stroops: String(row.reward_stroops),
    expires_at: row.expires_at,
    metadata_hash: row.metadata_hash,
    status: row.status as RequestStatus,
    contract_id: row.contract_id,
    funding_tx_hash: row.funding_tx_hash,
    payout_tx_hash: row.payout_tx_hash,
    refund_tx_hash: row.refund_tx_hash,
    selected_submission_id: row.selected_submission_id,
    last_synced_at: row.last_synced_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function toStoredChainTx(row: ChainTransactionDbRow): StoredChainTransaction {
  return {
    id: row.id,
    request_id: row.request_id,
    operation: row.operation as "FUND" | "PAYOUT" | "REFUND",
    tx_hash: row.tx_hash.toLowerCase(),
    status: row.status as ChainTransactionStatus,
    ledger: row.ledger === null ? null : Number(row.ledger),
    error_message: row.error_message,
    created_at: row.created_at,
  };
}

function persistenceFailure(context: string): FundingError {
  return new FundingError(
    502,
    "persistence_error",
    `${context} failed on the server database.`,
  );
}

const STATUS_RANK: Record<ChainTransactionStatus, number> = {
  SUBMITTED: 0,
  UNKNOWN: 1,
  FAILED: 2,
  CONFIRMED: 3,
};

export function createFundingServiceClient(
  secrets = getServerWalletSecrets(),
): SupabaseClient<FundingDatabase> {
  const noStoreFetch: typeof fetch = (input, init) =>
    fetch(input, { ...init, cache: "no-store" });
  return createClient<FundingDatabase>(
    secrets.supabaseUrl,
    secrets.serviceRoleKey,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { fetch: noStoreFetch },
    },
  );
}

export function createSupabaseEscrowFundingStore(
  client: SupabaseClient<FundingDatabase> = createFundingServiceClient(),
): EscrowFundingStore {
  return {
    async findRequestById(id: string): Promise<StoredRequestRow | null> {
      const { data, error } = await client
        .from("requests")
        .select(REQUEST_SELECT)
        .eq("id", id)
        .maybeSingle();
      if (error) throw persistenceFailure("Reading request");
      return data ? toStoredRequestRow(data) : null;
    },

    async insertRequest(
      values: NewStoredRequestValues,
    ): Promise<StoredRequestRow> {
      const insertPayload: EscrowRequestDbInsert = {
        chain_request_id: values.chain_request_id,
        requester_wallet: values.requester_wallet,
        title: values.title,
        question: values.question,
        category: values.category,
        place_name: values.place_name,
        location_description: values.location_description,
        latitude: values.latitude,
        longitude: values.longitude,
        radius_meters: values.radius_meters,
        evidence_guidance: values.evidence_guidance,
        reward_stroops: values.reward_stroops,
        expires_at: values.expires_at,
        metadata_hash: values.metadata_hash,
        status: values.status,
        contract_id: values.contract_id,
        funding_tx_hash: values.funding_tx_hash,
        last_synced_at: values.last_synced_at,
      };
      const { data, error } = await client
        .from("requests")
        .insert(insertPayload)
        .select(REQUEST_SELECT)
        .single();
      if (error || !data) {
        if (error?.code === "23505") {
          throw new FundingError(
            409,
            "reconciliation_required",
            "A conflicting chain request ID already exists. Retrying with a fresh draft is safe.",
          );
        }
        throw persistenceFailure("Creating draft request");
      }
      return toStoredRequestRow(data);
    },

    async updateRequest(
      id: string,
      patch: StoredRequestPatch,
    ): Promise<StoredRequestRow | null> {
      const updatePayload: EscrowRequestDbUpdate = {};
      if (patch.status !== undefined) updatePayload.status = patch.status;
      if (patch.contract_id !== undefined)
        updatePayload.contract_id = patch.contract_id;
      if (patch.funding_tx_hash !== undefined)
        updatePayload.funding_tx_hash = patch.funding_tx_hash;
      if (patch.payout_tx_hash !== undefined)
        updatePayload.payout_tx_hash = patch.payout_tx_hash;
      if (patch.refund_tx_hash !== undefined)
        updatePayload.refund_tx_hash = patch.refund_tx_hash;
      if (patch.selected_submission_id !== undefined)
        updatePayload.selected_submission_id = patch.selected_submission_id;
      if (patch.last_synced_at !== undefined)
        updatePayload.last_synced_at = patch.last_synced_at;

      const { data, error } = await client
        .from("requests")
        .update(updatePayload)
        .eq("id", id)
        .select(REQUEST_SELECT)
        .maybeSingle();
      if (error) throw persistenceFailure("Updating request state");
      return data ? toStoredRequestRow(data) : null;
    },

    async listFundTransactions(
      requestUuid: string,
    ): Promise<StoredChainTransaction[]> {
      const { data, error } = await client
        .from("chain_transactions")
        .select(CHAIN_TX_SELECT)
        .eq("request_id", requestUuid)
        .eq("operation", "FUND")
        .order("created_at", { ascending: true })
        .limit(100);
      if (error) throw persistenceFailure("Reading funding transactions");
      return (data ?? []).map(toStoredChainTx);
    },

    async upsertFundTransaction(
      values: UpsertFundTransactionInput,
    ): Promise<StoredChainTransaction> {
      const txHash = values.tx_hash.toLowerCase();
      const { data: existing, error: lookupError } = await client
        .from("chain_transactions")
        .select(CHAIN_TX_SELECT)
        .eq("tx_hash", txHash)
        .maybeSingle();
      if (lookupError) throw persistenceFailure("Looking up transaction");

      if (existing) {
        if (
          existing.request_id !== values.request_id ||
          existing.operation !== (values.operation ?? "FUND")
        ) {
          throw new FundingError(
            409,
            "tx_hash_conflict",
            "This transaction hash is already linked to another record.",
          );
        }
        const prevStatus = existing.status as ChainTransactionStatus;
        const nextStatus =
          STATUS_RANK[values.status] >= STATUS_RANK[prevStatus]
            ? values.status
            : prevStatus;
        const updatePayload: ChainTransactionDbUpdate = {
          status: nextStatus,
        };
        const nextLedger =
          values.ledger !== undefined && values.ledger !== null
            ? values.ledger
            : existing.ledger === null
              ? null
              : Number(existing.ledger);
        if (nextLedger !== null) updatePayload.ledger = nextLedger;

        const nextError =
          values.error_message !== undefined
            ? (values.error_message?.slice(0, 500) ?? null)
            : nextStatus === "CONFIRMED"
              ? null
              : existing.error_message;
        updatePayload.error_message = nextError;

        const { data: updated, error: updateError } = await client
          .from("chain_transactions")
          .update(updatePayload)
          .eq("id", existing.id)
          .select(CHAIN_TX_SELECT)
          .single();
        if (updateError || !updated)
          throw persistenceFailure("Updating transaction");
        return toStoredChainTx(updated);
      }

      const insertPayload: ChainTransactionDbInsert = {
        request_id: values.request_id,
        operation: values.operation ?? "FUND",
        tx_hash: txHash,
        status: values.status,
        ledger: values.ledger ?? null,
        error_message: values.error_message?.slice(0, 500) ?? null,
      };
      const { data: inserted, error: insertError } = await client
        .from("chain_transactions")
        .insert(insertPayload)
        .select(CHAIN_TX_SELECT)
        .single();
      if (insertError || !inserted) {
        if (insertError?.code === "23505") {
          const { data: raced } = await client
            .from("chain_transactions")
            .select(CHAIN_TX_SELECT)
            .eq("tx_hash", txHash)
            .maybeSingle();
          if (raced && raced.request_id === values.request_id) {
            return toStoredChainTx(raced);
          }
          throw new FundingError(
            409,
            "tx_hash_conflict",
            "Transaction hash is already linked elsewhere.",
          );
        }
        throw persistenceFailure("Recording transaction hash");
      }
      return toStoredChainTx(inserted);
    },
  };
}
