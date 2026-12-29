import type { OnChainEscrowRecord } from "./tx";

export interface BuildPreparedCreateRequestParams {
  contractId: string;
  requester: string;
  chainRequestId: string;
  rewardStroops: bigint;
  expiresAtUnixSeconds: number;
  metadataHashHex: string;
}

export interface PreparedCreateRequestTx {
  unsignedXdr: string;
  feeStroops: string | null;
  authEntryCount: number;
}

export type TxLookupInfo =
  | {
      found: true;
      source: "rpc" | "horizon";
      success: boolean;
      ledger: number | null;
      closedAtUnixSeconds: number | null;
      envelopeXdr: string | null;
      failureDetail: string | null;
    }
  | {
      found: false;
      source: "rpc" | "horizon";
    };

export interface EscrowChainGateway {
  buildPreparedCreateRequestXdr(
    params: BuildPreparedCreateRequestParams,
  ): Promise<PreparedCreateRequestTx>;
  simulateGetRequest(params: {
    contractId: string;
    chainRequestId: string;
    sourceAddress: string;
  }): Promise<{ record: OnChainEscrowRecord | null; latestLedger: number }>;
  getTokenBalanceStroops(params: {
    contractId: string;
    tokenContractId: string;
    sourceAddress: string;
  }): Promise<string | null>;
  getTransactionInfo(txHash: string): Promise<TxLookupInfo>;
  findCreateRequestTxHashByEvent(params: {
    contractId: string;
    chainRequestId: string;
    referenceLedger: number;
  }): Promise<string | null>;
  getLatestLedgerCloseTimeUnixSeconds(): Promise<number | null>;
}
