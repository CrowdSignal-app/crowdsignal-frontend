import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseEscrowFundingStore } from "../../funding/server/store";
import { FundingError } from "../../funding/shared";
import type {
  StoredChainTransaction,
  UpsertFundTransactionInput,
} from "../../funding/store-types";
import { getServerWalletSecrets } from "../../wallet/server/supabase-admin";
import type { RequestStatus, SubmissionStatus } from "../../types";
import type {
  SettlementStore,
  StoredSubmissionSummary,
} from "./store-types";

type SubmissionRow = {
  id: string;
  request_id: string;
  contributor_wallet: string;
  status: string;
};

type ChainTxRow = {
  id: string;
  request_id: string;
  operation: string;
  tx_hash: string;
  status: string;
  ledger: number | string | null;
  error_message: string | null;
  created_at: string;
};

type SettlementDatabase = {
  public: {
    Tables: {
      submissions: {
        Row: SubmissionRow;
        Insert: Record<string, unknown>;
        Update: { status?: string };
        Relationships: [];
      };
      chain_transactions: {
        Row: ChainTxRow;
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
  };
};

function toSubmissionSummary(row: SubmissionRow): StoredSubmissionSummary {
  return {
    id: String(row.id),
    request_id: String(row.request_id),
    contributor_wallet: String(row.contributor_wallet),
    status: row.status as SubmissionStatus,
  };
}

function toStoredChainTx(row: ChainTxRow): StoredChainTransaction {
  return {
    id: String(row.id),
    request_id: String(row.request_id),
    operation: row.operation as "FUND" | "PAYOUT" | "REFUND",
    tx_hash: String(row.tx_hash).toLowerCase(),
    status: row.status as StoredChainTransaction["status"],
    ledger: row.ledger === null ? null : Number(row.ledger),
    error_message: row.error_message,
    created_at: String(row.created_at),
  };
}

function persistenceFailure(context: string): FundingError {
  return new FundingError(
    502,
    "persistence_error",
    `${context} failed on the server database.`,
  );
}

export function createSupabaseSettlementStore(): SettlementStore {
  const secrets = getServerWalletSecrets();
  const noStoreFetch: typeof fetch = (input, init) =>
    fetch(input, { ...init, cache: "no-store" });
  const client = createClient<SettlementDatabase>(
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
  const base = createSupabaseEscrowFundingStore();

  return {
    ...base,
    async listChainTransactions(
      requestUuid: string,
      operation: "PAYOUT" | "REFUND",
    ): Promise<StoredChainTransaction[]> {
      const { data, error } = await client
        .from("chain_transactions")
        .select(
          "id, request_id, operation, tx_hash, status, ledger, error_message, created_at",
        )
        .eq("request_id", requestUuid)
        .eq("operation", operation)
        .order("created_at", { ascending: true })
        .limit(100);
      if (error) throw persistenceFailure("Reading settlement transactions");
      return (data ?? []).map(toStoredChainTx);
    },
    async findSubmissionById(
      submissionId: string,
    ): Promise<StoredSubmissionSummary | null> {
      const { data, error } = await client
        .from("submissions")
        .select("id, request_id, contributor_wallet, status")
        .eq("id", submissionId)
        .maybeSingle();
      if (error) throw persistenceFailure("Reading submission");
      return data ? toSubmissionSummary(data) : null;
    },
    async listRequestSubmissions(
      requestId: string,
    ): Promise<StoredSubmissionSummary[]> {
      const { data, error } = await client
        .from("submissions")
        .select("id, request_id, contributor_wallet, status")
        .eq("request_id", requestId);
      if (error) throw persistenceFailure("Reading submissions");
      return (data ?? []).map(toSubmissionSummary);
    },
    async updateSubmissionStatus(
      submissionId: string,
      status: SubmissionStatus,
    ): Promise<void> {
      const { error } = await client
        .from("submissions")
        .update({ status })
        .eq("id", submissionId);
      if (error) throw persistenceFailure("Updating submission status");
    },
    async updateRequestStatus(
      id: string,
      patch: {
        status?: RequestStatus;
        payout_tx_hash?: string | null;
        refund_tx_hash?: string | null;
        selected_submission_id?: string | null;
        last_synced_at?: string | null;
      },
    ): Promise<void> {
      const { error } = await client.from("requests").update(patch).eq("id", id);
      if (error) throw persistenceFailure("Updating request state");
    },
    upsertFundTransaction(values: UpsertFundTransactionInput) {
      return base.upsertFundTransaction(values);
    },
  };
}
