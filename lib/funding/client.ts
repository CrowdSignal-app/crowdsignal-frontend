import { TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import { mapWalletError } from "../wallet/errors";
import { TESTNET_NETWORK_PASSPHRASE } from "../wallet/constants";
import {
  ESCROW_FUNDING_PREPARE_PATH,
  ESCROW_FUNDING_SYNC_PATH,
  FundingError,
  SYNC_MAX_POLLS,
  SYNC_POLL_INTERVAL_MS,
  expiresAtUnixSeconds,
  isStellarAccountId,
  isTxHash,
  type FundingDraftInput,
  type FundingErrorCode,
  type FundingPrepareResult,
  type FundingRowSnapshot,
  type FundingSyncResult,
} from "./shared";
import { transactionHashFromXdr, verifyCreateRequestTxEnvelope } from "./tx";

export type FundingProgressStage =
  "preparing" | "signing" | "broadcasting" | "syncing";

export interface BroadcastOutcome {
  status: string;
  hash?: string | null;
  errorMessage?: string | null;
}

export interface FundingClientDeps {
  signTransaction: (
    xdr: string,
  ) => Promise<{ signedTxXdr: string; signerAddress: string }>;
  fetchFn?: typeof fetch;
  broadcastTransaction?: (signedTxXdr: string) => Promise<BroadcastOutcome>;
  sleep?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  maxPolls?: number;
  onProgress?: (stage: FundingProgressStage, detail?: string) => void;
}

export interface RunFundingFlowInput {
  token: string;
  sessionWallet: string;
  draft?: FundingDraftInput;
  requestId?: string;
  txHash?: string | null;
}

export interface SyncFundingInput {
  token: string;
  requestId: string;
  txHash?: string | null;
  cancelled?: boolean;
}

const KNOWN_FUNDING_CODES: ReadonlySet<string> = new Set<FundingErrorCode>([
  "invalid_request",
  "invalid_json",
  "payload_too_large",
  "invalid_draft",
  "invalid_request_id",
  "invalid_tx_hash",
  "unauthorized",
  "session_expired",
  "forbidden",
  "not_found",
  "contract_not_configured",
  "wallet_account_unfunded",
  "already_funded_on_chain",
  "funding_in_progress",
  "expired_unfunded",
  "reconciliation_required",
  "tx_hash_conflict",
  "chain_read_failed",
  "prepare_failed",
  "persistence_error",
  "server_misconfigured",
  "network_unreachable",
  "signing_failed",
  "wrong_network",
]);

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isTerminalSyncOutcome(outcome: FundingSyncResult["outcome"]): boolean {
  return (
    outcome === "confirmed" ||
    outcome === "failed" ||
    outcome === "reconciliation_required"
  );
}

async function postFundingJson<T>(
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
    throw new FundingError(
      0,
      "network_unreachable",
      "Could not reach the CrowdSignal funding API. Check your connection and sync status before retrying.",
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
    const errorOptions =
      typeof rawRequestId === "string" && rawRequestId.length > 0
        ? { requestId: rawRequestId }
        : undefined;
    const rawCode = record.error?.code;
    const code: FundingErrorCode =
      typeof rawCode === "string" && KNOWN_FUNDING_CODES.has(rawCode)
        ? (rawCode as FundingErrorCode)
        : response.status === 401
          ? "session_expired"
          : "invalid_request";
    const message =
      typeof record.error?.message === "string" && record.error.message
        ? record.error.message
        : `Funding API request failed with HTTP ${response.status}.`;
    throw new FundingError(response.status, code, message, errorOptions);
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

export async function syncRequestFunding(
  input: SyncFundingInput,
  deps: Pick<FundingClientDeps, "fetchFn">,
): Promise<FundingSyncResult> {
  const fetchFn = deps.fetchFn ?? fetch;
  const body: Record<string, unknown> = { request_id: input.requestId };
  if (input.txHash) body.tx_hash = input.txHash;
  if (input.cancelled === true) body.cancelled = true;
  return postFundingJson<FundingSyncResult>(
    ESCROW_FUNDING_SYNC_PATH,
    input.token,
    body,
    fetchFn,
  );
}

async function cancelUnbroadcastFunding(
  token: string,
  request: FundingRowSnapshot,
  fallbackMessage: string,
  fetchFn: typeof fetch,
): Promise<FundingSyncResult> {
  try {
    return await postFundingJson<FundingSyncResult>(
      ESCROW_FUNDING_SYNC_PATH,
      token,
      { request_id: request.id, cancelled: true },
      fetchFn,
    );
  } catch {
    return {
      outcome: "cancelled",
      chainEscrowStatus: "NOT_CREATED",
      request,
      submittedTxHash: null,
      confirmedTxHash: null,
      confirmedLedger: null,
      contractTokenBalanceStroops: null,
      message: `${fallbackMessage} (Status sync will reconcile on reload.)`,
      retryable: true,
    };
  }
}

async function pollForConfirmation(
  token: string,
  requestId: string,
  initial: FundingSyncResult,
  deps: FundingClientDeps,
): Promise<FundingSyncResult> {
  if (isTerminalSyncOutcome(initial.outcome)) return initial;

  const fetchFn = deps.fetchFn ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const intervalMs = deps.pollIntervalMs ?? SYNC_POLL_INTERVAL_MS;
  const maxPolls = deps.maxPolls ?? SYNC_MAX_POLLS;
  let latest = initial;

  for (let attempt = 0; attempt < maxPolls; attempt += 1) {
    await sleep(intervalMs);
    try {
      latest = await postFundingJson<FundingSyncResult>(
        ESCROW_FUNDING_SYNC_PATH,
        token,
        { request_id: requestId },
        fetchFn,
      );
      if (isTerminalSyncOutcome(latest.outcome)) {
        return latest;
      }
    } catch {
      // Transient network error during polling: keep last known state and retry.
    }
  }

  if (latest.outcome === "pending") {
    return {
      ...latest,
      message:
        "Still awaiting confirmation on Stellar Testnet after polling. Status reconciles automatically on sync or reload — do not create a duplicate request.",
    };
  }
  return latest;
}

export async function runFundingFlow(
  input: RunFundingFlowInput,
  deps: FundingClientDeps,
): Promise<FundingSyncResult> {
  if (!input.token || !isStellarAccountId(input.sessionWallet)) {
    throw new FundingError(
      401,
      "session_expired",
      "Verify your Stellar Testnet wallet session before funding.",
    );
  }
  if (!input.requestId && !input.draft) {
    throw new FundingError(
      400,
      "invalid_request",
      "Provide a request draft or existing request_id to fund.",
    );
  }

  const fetchFn = deps.fetchFn ?? fetch;
  deps.onProgress?.("preparing");

  const prepareBody: Record<string, unknown> = input.requestId
    ? { request_id: input.requestId }
    : { draft: input.draft };
  if (input.txHash) prepareBody.tx_hash = input.txHash;

  let prep: FundingPrepareResult;
  try {
    prep = await postFundingJson<FundingPrepareResult>(
      ESCROW_FUNDING_PREPARE_PATH,
      input.token,
      prepareBody,
      fetchFn,
    );
  } catch (err) {
    if (
      err instanceof FundingError &&
      err.code === "funding_in_progress" &&
      input.requestId
    ) {
      deps.onProgress?.("syncing");
      try {
        const synced = await syncRequestFunding(
          { token: input.token, requestId: input.requestId },
          { fetchFn },
        );
        return await pollForConfirmation(
          input.token,
          input.requestId,
          {
            ...synced,
            message: `${synced.message} An existing attempt is already being tracked; no second signature was requested.`,
          },
          deps,
        );
      } catch (syncErr) {
        if (syncErr instanceof FundingError) throw syncErr;
        throw err;
      }
    }
    throw err;
  }

  if (prep.mode === "already_confirmed") {
    return {
      outcome: "confirmed",
      chainEscrowStatus: "FUNDED",
      request: prep.request,
      submittedTxHash: prep.request.funding_tx_hash,
      confirmedTxHash: prep.request.funding_tx_hash,
      confirmedLedger: null,
      contractTokenBalanceStroops: null,
      message: prep.message,
      retryable: false,
    };
  }

  try {
    return await runPreparedFundingFlow(
      input.token,
      input.sessionWallet,
      prep,
      fetchFn,
      deps,
    );
  } catch (err) {
    if (err instanceof FundingError && !err.requestId) {
      throw new FundingError(err.status, err.code, err.message, {
        requestId: prep.request.id,
      });
    }
    throw err;
  }
}

async function runPreparedFundingFlow(
  token: string,
  sessionWallet: string,
  prep: FundingPrepareResult,
  fetchFn: typeof fetch,
  deps: FundingClientDeps,
): Promise<FundingSyncResult> {
  const unsignedXdr = prep.unsigned_xdr;
  if (!unsignedXdr) {
    throw new FundingError(
      502,
      "prepare_failed",
      "Funding preparation returned no transaction XDR.",
    );
  }

  if (prep.request.requester_wallet !== sessionWallet) {
    throw new FundingError(
      403,
      "forbidden",
      "Prepared request belongs to a different wallet than the verified session.",
    );
  }

  const expiresUnix = expiresAtUnixSeconds(prep.request.expires_at);
  if (expiresUnix === null) {
    throw new FundingError(
      502,
      "prepare_failed",
      "Prepared request expiry is invalid.",
    );
  }

  const expectation = {
    sourceAddress: sessionWallet,
    contractId: prep.contract_id,
    chainRequestId: prep.request.chain_request_id,
    rewardStroops: BigInt(prep.request.reward_stroops),
    expiresAtUnixSeconds: expiresUnix,
    metadataHashHex: prep.request.metadata_hash,
  };

  const preCheck = verifyCreateRequestTxEnvelope(
    unsignedXdr,
    expectation,
    TESTNET_NETWORK_PASSPHRASE,
  );
  if (!preCheck.ok) {
    throw new FundingError(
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
    if (mapped.code === "user_rejected") {
      return cancelUnbroadcastFunding(
        token,
        prep.request,
        "Signing was cancelled in the wallet. No transaction was broadcast and your wallet was not charged.",
        fetchFn,
      );
    }
    await cancelUnbroadcastFunding(
      token,
      prep.request,
      "Wallet signing did not complete.",
      fetchFn,
    );
    throw new FundingError(400, "signing_failed", mapped.message);
  }

  if (signed.signerAddress && signed.signerAddress !== sessionWallet) {
    await cancelUnbroadcastFunding(
      token,
      prep.request,
      "Wallet account changed during signing.",
      fetchFn,
    );
    throw new FundingError(
      403,
      "forbidden",
      "Wallet returned a signature for a different account. No transaction was broadcast.",
    );
  }
  if (!signed.signedTxXdr) {
    await cancelUnbroadcastFunding(
      token,
      prep.request,
      "Wallet returned an empty signed transaction.",
      fetchFn,
    );
    throw new FundingError(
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
    request_id: prep.request.id,
    tx_hash: txHash,
  };
  if (broadcast.status === "ERROR") {
    body.submission_error =
      broadcast.errorMessage || "RPC rejected transaction submission.";
  }

  let firstSync: FundingSyncResult;
  try {
    firstSync = await postFundingJson<FundingSyncResult>(
      ESCROW_FUNDING_SYNC_PATH,
      token,
      body,
      fetchFn,
    );
  } catch (err) {
    await (deps.sleep ?? defaultSleep)(1500);
    try {
      firstSync = await postFundingJson<FundingSyncResult>(
        ESCROW_FUNDING_SYNC_PATH,
        token,
        { request_id: prep.request.id, tx_hash: txHash },
        fetchFn,
      );
    } catch {
      throw err instanceof FundingError
        ? new FundingError(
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
      token,
      prep.request.id,
      {
        ...firstSync,
        message: `${broadcast.errorMessage} ${firstSync.message}`,
      },
      deps,
    );
  }

  return pollForConfirmation(token, prep.request.id, firstSync, deps);
}
