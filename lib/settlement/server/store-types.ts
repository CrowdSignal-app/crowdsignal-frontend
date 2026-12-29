import type {
  EscrowFundingStore,
  StoredChainTransaction,
} from "../../funding/store-types";
import type { SubmissionStatus } from "../../types";

export interface StoredSubmissionSummary {
  id: string;
  request_id: string;
  contributor_wallet: string;
  status: SubmissionStatus;
}

export interface SettlementStore extends EscrowFundingStore {
  listChainTransactions(
    requestUuid: string,
    operation: "PAYOUT" | "REFUND",
  ): Promise<StoredChainTransaction[]>;
  findSubmissionById(
    submissionId: string,
  ): Promise<StoredSubmissionSummary | null>;
  listRequestSubmissions(requestId: string): Promise<StoredSubmissionSummary[]>;
  updateSubmissionStatus(
    submissionId: string,
    status: SubmissionStatus,
  ): Promise<void>;
}
