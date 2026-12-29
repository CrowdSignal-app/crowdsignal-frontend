import { TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import { mapWalletError } from "../wallet/errors";
import { TESTNET_NETWORK_PASSPHRASE } from "../wallet/constants";
import { isTxHash } from "../funding/shared";
import { transactionHashFromXdr } from "../funding/tx";
import type { BroadcastOutcome } from "../funding/client";
import {
  ESCROW_SETTLEMENT_PREPARE_PATH,
  ESCROW_SETTLEMENT_SYNC_PATH,
  KNOWN_SETTLEMENT_CODES,
  SETTLEMENT_SYNC_MAX_POLLS,
  SETTLEMENT_SYNC_POLL_INTERVAL_MS,
  SettlementError,
  isSettlementAction,
  isSettlementAccount,
  type SettlementAction,
  type SettlementErrorCode,
  type SettlementPrepareResult,
  type SettlementSyncResult,
} from "./shared";
import {
  verifyRefundExpiredTxEnvelope,
  verifyReleaseRewardTxEnvelope,
} from "./tx";

export type SettlementProgressStage =
  "preparing" | "signing" | "broadcasting" | "syncing";

export interface SettlementClientDeps {
  signTransaction: (
    xdr: string,
  ) => Promise<{ signedTxXdr: string; signerAddress: string }>;
  fetchFn?: typeof fetch;
  broadcastTransaction?: (signedTxXdr: string) => Promise<BroadcastOutcome>;
  sleep?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  maxPolls?: number;
  onProgress?: (stage: SettlementProgressStage, detail?: string) => void;
}

export interface RunSettlementFlowInput {
  token: string;
  sessionWallet: string;
  action: SettlementAction;
  requestId: string;
  submissionId?: string | null;
  txHash?: string | null;
}

export interface SyncSettlementInput {
  token: string;
  action: SettlementAction;
  requestId: string;
  submissionId?: string | null;
  txHash?: string | null;
  cancelled?: boolean;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isTerminalOutcome(outcome: SettlementSyncResult["outcome"]): boolean {
  return (
    outcome === "confirmed" ||
    outcome === "failed" ||
    outcome === "reconciliation_required" ||
    outcome === "cancelled"
  );
}

async function postSettlementJson<T>(
  path: string,
  token: string,
  body: Record<string, unknown>,
  fetchFn: typeof fetch,
): Promise<T> {
  let response: Response;
  try {
    response = await fetchFn(path, {
      method: "POST",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new SettlementError(
      0,
      "network_unreachable",
      "Could not reach the CrowdSignal settlement API. Check your connection and sync status before retrying.",
    );
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const record =
      payload && typeof payload === "object"
        ? (payload as {
            error?: {
              code?: unknown;
              message?: unknown;
              request_id?: unknown;
            };
          })
        : {};
    const rawRequestId = record.error?.request_id;
    const code: SettlementErrorCode =
      typeof record.error?.code === "string" &&
      KNOWN_SETTLEMENT_CODES.has(record.error.code)
        ? (record.error.code as SettlementErrorCode)
        : response.status === 401
          ? "session_expired"
          : "invalid_request";
    const message =
      typeof record.error?.message === "string" && record.error.message
        ? record.error.message
        : `Settlement API request failed with HTTP ${response.status}.`;
    throw new SettlementError(response.status, code, message, {
      requestId:
        typeof rawRequestId === "string" && rawRequestId.length > 0
          ? rawRequestId
          : undefined,
    });
  }
  return payload as T;
}

async function defaultBroadcastTransaction(
  signedTxXdr: string,
): Promise<BroadcastOutcome> {
  const rpcUrl =
    process.env.NEXT_PUBLIC_SOROBAN_RPC_URL?.trim() ||
    "https://soroban-testnet.stellar.org";
  const allowHttp =
    rpcUrl.startsWith("http://127.0.0.1") ||
    rpcUrl.startsWith("http://localhost");
  const server = new rpc.Server(rpcUrl, { allowHttp });
  const tx = TransactionBuilder.fromXDR(
    signedTxXdr,
    TESTNET_NETWORK_PASSPHRASE,
  );
  const response = await server.sendTransaction(tx);
  return {
    status: String(response.status),
    hash: typeof response.hash === "string" ? response.hash : null,
    errorMessage:
      String(response.status) === "ERROR"
        ? "Soroban RPC rejected the transaction during submission preflight."
        : null,
  };
}

export async function syncSettlementStatus(
  input: SyncSettlementInput,
  deps: Pick<SettlementClientDeps, "fetchFn">,
): Promise<SettlementSyncResult> {
  const body: Record<string, unknown> = {
    action: input.action,
    request_id: input.requestId,
  };
  if (input.submissionId) body.submission_id = input.submissionId;
  if (input.txHash) body.tx_hash = input.txHash;
  if (input.cancelled === true) body.cancelled = true;
  return postSettlementJson<SettlementSyncResult>(
    ESCROW_SETTLEMENT_SYNC_PATH,
    input.token,
    body,
    deps.fetchFn ?? fetch,
  );
}

async function cancelUnbroadcastSettlement(
  token: string,
  input: RunSettlementFlowInput,
  request: SettlementPrepareResult["request"],
  fallbackMessage: string,
  fetchFn: typeof fetch,
): Promise<SettlementSyncResult> {
  try {
    return await postSettlementJson<SettlementSyncResult>(
      ESCROW_SETTLEMENT_SYNC_PATH,
      token,
      {
        action: input.action,
        request_id: input.requestId,
        ...(input.submissionId ? { submission_id: input.submissionId } : {}),
        cancelled: true,
      },
      fetchFn,
    );
  } catch {
    return {
      outcome: "cancelled",
      action: input.action,
      chainEscrowStatus: "FUNDED",
      request,
      submittedTxHash: null,
      confirmedTxHash: null,
      confirmedLedger: null,
      contributor: null,
      message: `${fallbackMessage} (Status sync will reconcile on reload.)`,
      retryable: true,
    };
  }
}

async function pollForConfirmation(
  token: string,
  input: RunSettlementFlowInput,
  initial: SettlementSyncResult,
  deps: SettlementClientDeps,
): Promise<SettlementSyncResult> {
  if (isTerminalOutcome(initial.outcome)) return initial;
  const sleep = deps.sleep ?? defaultSleep;
  const intervalMs = deps.pollIntervalMs ?? SETTLEMENT_SYNC_POLL_INTERVAL_MS;
  const maxPolls = deps.maxPolls ?? SETTLEMENT_SYNC_MAX_POLLS;
  let latest = initial;
  for (let attempt = 0; attempt < maxPolls; attempt += 1) {
    await sleep(intervalMs);
    try {
      latest = await syncSettlementStatus(
        {
          token,
          action: input.action,
          requestId: input.requestId,
          submissionId: input.submissionId,
        },
        { fetchFn: deps.fetchFn },
      );
      if (isTerminalOutcome(latest.outcome)) return latest;
    } catch {
      // Transient network error during polling: keep last known state and retry.
    }
  }
  if (latest.outcome === "pending") {
    return {
      ...latest,
      message:
        "Still awaiting confirmation on Stellar Testnet after polling. Status reconciles automatically on sync or reload — do not submit a duplicate transaction.",
    };
  }
  return latest;
}

export async function runSettlementFlow(
  input: RunSettlementFlowInput,
  deps: SettlementClientDeps,
): Promise<SettlementSyncResult> {
  if (!input.token || !isSettlementAccount(input.sessionWallet)) {
    throw new SettlementError(
      401,
      "session_expired",
      "Verify your Stellar Testnet wallet session before settling escrow.",
    );
  }
  if (!isSettlementAction(input.action)) {
    throw new SettlementError(
      400,
      "invalid_request",
      "Invalid settlement action.",
    );
  }
  const fetchFn = deps.fetchFn ?? fetch;
  deps.onProgress?.("preparing");

  let prep: SettlementPrepareResult;
  try {
    prep = await postSettlementJson<SettlementPrepareResult>(
      ESCROW_SETTLEMENT_PREPARE_PATH,
      input.token,
      {
        action: input.action,
        request_id: input.requestId,
        ...(input.submissionId ? { submission_id: input.submissionId } : {}),
      },
      fetchFn,
    );
  } catch (err) {
    if (
      err instanceof SettlementError &&
      err.code === "settlement_in_progress"
    ) {
      deps.onProgress?.("syncing");
      const synced = await syncSettlementStatus(
        {
          token: input.token,
          action: input.action,
          requestId: input.requestId,
          submissionId: input.submissionId,
        },
        { fetchFn },
      );
      return pollForConfirmation(
        input.token,
        input,
        {
          ...synced,
          message: `${synced.message} An existing attempt is already being tracked; no second signature was requested.`,
        },
        deps,
      );
    }
    throw err;
  }

  if (prep.mode === "already_settled") {
    return {
      outcome: "confirmed",
      action: input.action,
      chainEscrowStatus:
        prep.action === "PAYOUT"
          ? "PAID"
          : prep.request.status === "REFUNDED"
            ? "REFUNDED"
            : "FUNDED",
      request: prep.request,
      submittedTxHash:
        prep.action === "PAYOUT"
          ? prep.request.payout_tx_hash
          : prep.request.refund_tx_hash,
      confirmedTxHash:
        prep.action === "PAYOUT"
          ? prep.request.payout_tx_hash
          : prep.request.refund_tx_hash,
      confirmedLedger: null,
      contributor: prep.contributor,
      message: prep.message,
      retryable: false,
    };
  }

  const unsignedXdr = prep.unsigned_xdr;
  if (!unsignedXdr) {
    throw new SettlementError(
      502,
      "prepare_failed",
      "Settlement preparation returned no transaction XDR.",
    );
  }
  if (prep.request.requester_wallet !== input.sessionWallet) {
    throw new SettlementError(
      403,
      "forbidden",
      "Prepared request belongs to a different wallet than the verified session.",
    );
  }

  const preCheck =
    input.action === "PAYOUT" && prep.contributor
      ? verifyReleaseRewardTxEnvelope(
          unsignedXdr,
          {
            sourceAddress: input.sessionWallet,
            contractId: prep.contract_id,
            chainRequestId: prep.request.chain_request_id.toLowerCase(),
            contributor: prep.contributor,
          },
          TESTNET_NETWORK_PASSPHRASE,
        )
      : input.action === "REFUND"
        ? verifyRefundExpiredTxEnvelope(
            unsignedXdr,
            {
              sourceAddress: input.sessionWallet,
              contractId: prep.contract_id,
              chainRequestId: prep.request.chain_request_id.toLowerCase(),
            },
            TESTNET_NETWORK_PASSPHRASE,
          )
        : { ok: false as const, reason: "Missing contributor for payout." };

  if (!preCheck.ok) {
    throw new SettlementError(
      502,
      "prepare_failed",
      `Refusing to sign unexpected transaction: ${preCheck.reason}`,
    );
  }

  deps.onProgress?.("signing");
  let signed: { signedTxXdr: string; signerAddress: string };
  try {
    signed = await deps.signTransaction(unsignedXdr);
  } catch (err) {
    const mapped = mapWalletError(err);
    return cancelUnbroadcastSettlement(
      input.token,
      input,
      prep.request,
      mapped.code === "user_rejected"
        ? "Signing was cancelled in the wallet. No transaction was broadcast and no funds moved."
        : "Wallet signing did not complete.",
      fetchFn,
    );
  }
  if (signed.signerAddress && signed.signerAddress !== input.sessionWallet) {
    await cancelUnbroadcastSettlement(
      input.token,
      input,
      prep.request,
      "Wallet account changed during signing.",
      fetchFn,
    );
    throw new SettlementError(
      403,
      "forbidden",
      "Wallet returned a signature for a different account. No transaction was broadcast.",
    );
  }
  if (!signed.signedTxXdr) {
    await cancelUnbroadcastSettlement(
      input.token,
      input,
      prep.request,
      "Wallet returned an empty signed transaction.",
      fetchFn,
    );
    throw new SettlementError(
      400,
      "signing_failed",
      "Wallet returned an empty signed transaction.",
    );
  }

  const localTxHash = transactionHashFromXdr(signed.signedTxXdr);
  deps.onProgress?.("broadcasting");
  let broadcast: BroadcastOutcome;
  try {
    broadcast = deps.broadcastTransaction
      ? await deps.broadcastTransaction(signed.signedTxXdr)
      : await defaultBroadcastTransaction(signed.signedTxXdr);
  } catch (err) {
    const detail =
      err instanceof Error ? err.message.slice(0, 200) : "network error";
    broadcast = {
      status: "TRANSPORT_UNKNOWN",
      hash: localTxHash,
      errorMessage: `Broadcast connection interrupted (${detail}); verifying chain state before assuming failure.`,
    };
  }

  const txHash =
    broadcast.hash && isTxHash(broadcast.hash)
      ? broadcast.hash.toLowerCase()
      : localTxHash;

  deps.onProgress?.("syncing");
  const body: Record<string, unknown> = {
    action: input.action,
    request_id: input.requestId,
    tx_hash: txHash,
    ...(input.submissionId ? { submission_id: input.submissionId } : {}),
  };
  if (broadcast.status === "ERROR") {
    body.submission_error =
      broadcast.errorMessage || "RPC rejected transaction submission.";
  }

  let firstSync: SettlementSyncResult;
  try {
    firstSync = await postSettlementJson<SettlementSyncResult>(
      ESCROW_SETTLEMENT_SYNC_PATH,
      input.token,
      body,
      fetchFn,
    );
  } catch (err) {
    await (deps.sleep ?? defaultSleep)(1500);
    try {
      firstSync = await syncSettlementStatus(
        {
          token: input.token,
          action: input.action,
          requestId: input.requestId,
          submissionId: input.submissionId,
          txHash,
        },
        { fetchFn },
      );
    } catch {
      throw err instanceof SettlementError
        ? new SettlementError(
            err.status,
            err.code,
            `${err.message} Transaction ${txHash} may already be on-chain; use Sync status to reconcile.`,
          )
        : err;
    }
  }

  if (broadcast.status === "ERROR" && firstSync.outcome === "failed") {
    return {
      ...firstSync,
      message: `${firstSync.message} (RPC preflight: ${broadcast.errorMessage ?? "rejected"})`,
    };
  }
  if (broadcast.status === "TRANSPORT_UNKNOWN" && broadcast.errorMessage) {
    return pollForConfirmation(
      input.token,
      input,
      {
        ...firstSync,
        message: `${broadcast.errorMessage} ${firstSync.message}`,
      },
      deps,
    );
  }
  return pollForConfirmation(input.token, input, firstSync, deps);
}
