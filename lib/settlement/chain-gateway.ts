import type {
  EscrowChainGateway,
  TxLookupInfo,
} from "../funding/chain-gateway";
import type { OnChainEscrowRecord } from "../funding/tx";

export interface PreparedSettlementTx {
  unsignedXdr: string;
  feeStroops: string | null;
  authEntryCount: number;
}

export interface SettlementChainGateway extends EscrowChainGateway {
  buildPreparedReleaseRewardXdr(params: {
    contractId: string;
    requester: string;
    chainRequestId: string;
    contributor: string;
  }): Promise<PreparedSettlementTx>;
  buildPreparedRefundExpiredXdr(params: {
    contractId: string;
    requester: string;
    chainRequestId: string;
  }): Promise<PreparedSettlementTx>;
  findSettlementTxHashByEvent(params: {
    contractId: string;
    chainRequestId: string;
    eventName: "reward_released" | "expired_refunded";
    referenceLedger: number;
  }): Promise<string | null>;
  getLatestLedgerCloseTimeUnixSeconds(): Promise<number | null>;
  simulateGetRequest(params: {
    contractId: string;
    chainRequestId: string;
    sourceAddress: string;
  }): Promise<{ record: OnChainEscrowRecord | null; latestLedger: number }>;
  getTransactionInfo(txHash: string): Promise<TxLookupInfo>;
}
