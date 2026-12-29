import "server-only";

import type { EscrowChainGateway, TxLookupInfo } from "../chain-gateway";
import {
  FundingError,
  NATIVE_XLM_SAC_TESTNET,
  TX_NOT_FOUND_GRACE_SECONDS,
  computeRowMetadataHash,
  expiresAtUnixSeconds,
  generateChainRequestIdHex,
  isChainRequestId,
  isContractId,
  isRequestUuid,
  isTxHash,
  toFundingRowSnapshot,
  validateFundingDraft,
  type ChainEscrowStatus,
  type CreateRequestTxExpectation,
  type FundingPrepareResult,
  type FundingSyncResult,
} from "../shared";
import type {
  EscrowFundingStore,
  StoredChainTransaction,
  StoredRequestRow,
} from "../store-types";
import { verifyCreateRequestTxEnvelope, type OnChainEscrowRecord } from "../tx";
import { TESTNET_NETWORK_PASSPHRASE } from "../../wallet/constants";

export interface EscrowFundingServiceDeps {
  store: EscrowFundingStore;
  chain: EscrowChainGateway;
  contractId: string;
  tokenContractId?: string;
  now?: () => number;
}

interface CoreSyncOptions {
  txHash?: string | null;
  cancelled?: boolean;
  nowUnixSeconds?: number;
  skipStalePendingReset?: boolean;
  rejectedSubmissionHash?: string | null;
  rejectedSubmissionDetail?: string | null;
}

const PRESERVE_LIFECYCLE_STATUSES = new Set([
  "PAYOUT_PENDING",
  "PAID",
  "REFUND_PENDING",
  "REFUNDED",
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultNowUnixSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function isoFromUnix(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString();
}

function assertConfiguredContract(deps: EscrowFundingServiceDeps): void {
  if (!isContractId(deps.contractId)) {
    throw new FundingError(
      503,
      "contract_not_configured",
      "Escrow contract ID is not configured on the server. Set NEXT_PUBLIC_ESCROW_CONTRACT_ID to the Testnet contract address.",
    );
  }
}

async function loadOwnedRequest(
  deps: EscrowFundingServiceDeps,
  walletAddress: string,
  requestId: string,
): Promise<StoredRequestRow> {
  const row = await deps.store.findRequestById(requestId);
  if (!row) {
    throw new FundingError(
      404,
      "not_found",
      "Request was not found for this wallet.",
    );
  }
  if (row.requester_wallet !== walletAddress) {
    throw new FundingError(
      403,
      "forbidden",
      "This request belongs to a different wallet. Funding requires the requester's verified session.",
    );
  }
  return row;
}

function buildExpectation(
  row: StoredRequestRow,
  contractId: string,
): CreateRequestTxExpectation {
  if (!isChainRequestId(row.chain_request_id)) {
    throw new FundingError(
      409,
      "reconciliation_required",
      "Stored chain_request_id is not a non-zero 32-byte hex value.",
    );
  }
  const expiresUnix = expiresAtUnixSeconds(row.expires_at);
  if (expiresUnix === null || expiresUnix <= 0) {
    throw new FundingError(
      409,
      "reconciliation_required",
      "Stored expires_at is invalid.",
    );
  }
  const rewardStroops = BigInt(String(row.reward_stroops));
  if (rewardStroops <= 0n) {
    throw new FundingError(
      409,
      "reconciliation_required",
      "Stored reward_stroops is not positive.",
    );
  }
  return {
    sourceAddress: row.requester_wallet,
    contractId,
    chainRequestId: row.chain_request_id.toLowerCase(),
    rewardStroops,
    expiresAtUnixSeconds: expiresUnix,
    metadataHashHex: row.metadata_hash.toLowerCase(),
  };
}

function onChainRecordMatches(
  record: OnChainEscrowRecord,
  row: StoredRequestRow,
  expected: CreateRequestTxExpectation,
): boolean {
  return (
    record.requester === row.requester_wallet &&
    record.rewardAmountStroops === expected.rewardStroops &&
    record.expiresAtUnixSeconds === expected.expiresAtUnixSeconds &&
    record.metadataHashHex.toLowerCase() === expected.metadataHashHex
  );
}

function classifyChainEscrow(
  record: OnChainEscrowRecord | null,
  row: StoredRequestRow,
  expected: CreateRequestTxExpectation,
): ChainEscrowStatus {
  if (!record) return "NOT_CREATED";
  if (!onChainRecordMatches(record, row, expected)) return "MISMATCH";
  if (record.status === "Funded") return "FUNDED";
  return "SETTLED_OTHER";
}

async function readContractBalanceSafe(
  deps: EscrowFundingServiceDeps,
  row: StoredRequestRow,
): Promise<string | null> {
  try {
    return await deps.chain.getTokenBalanceStroops({
      contractId: deps.contractId,
      tokenContractId: deps.tokenContractId ?? NATIVE_XLM_SAC_TESTNET,
      sourceAddress: row.requester_wallet,
    });
  } catch {
    return null;
  }
}

async function verifyRowMetadataIntegrity(
  deps: EscrowFundingServiceDeps,
  row: StoredRequestRow,
  nowUnixSeconds: number,
): Promise<boolean> {
  const recomputed = await computeRowMetadataHash(row);
  if (recomputed.toLowerCase() === row.metadata_hash.toLowerCase()) {
    return true;
  }
  await deps.store.updateRequest(row.id, {
    status: "RECONCILIATION_REQUIRED",
    last_synced_at: isoFromUnix(nowUnixSeconds),
  });
  return false;
}

function sortCandidateHashes(
  txRows: StoredChainTransaction[],
  extraHashes: string[],
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const push = (value: string) => {
    const normalized = value.toLowerCase();
    if (isTxHash(normalized) && !seen.has(normalized)) {
      seen.add(normalized);
      ordered.push(normalized);
    }
  };
  for (const value of extraHashes) push(value);

  const rank = (row: StoredChainTransaction) => {
    if (row.status === "SUBMITTED" || row.status === "UNKNOWN") return 0;
    if (row.status === "CONFIRMED") return 1;
    return 2;
  };
  const sorted = [...txRows].sort((a, b) => rank(a) - rank(b));
  for (const row of sorted) push(row.tx_hash);
  return ordered.slice(0, 25);
}

async function markChainTxFromLookup(
  deps: EscrowFundingServiceDeps,
  row: StoredRequestRow,
  hash: string,
  info: TxLookupInfo,
  envelopeMismatch?: string,
): Promise<void> {
  if (!info.found) return;
  if (!info.success) {
    await deps.store.upsertFundTransaction({
      request_id: row.id,
      tx_hash: hash,
      status: "FAILED",
      ledger: info.ledger,
      error_message: info.failureDetail ?? "Transaction failed on-chain.",
    });
    return;
  }
  if (envelopeMismatch) {
    await deps.store.upsertFundTransaction({
      request_id: row.id,
      tx_hash: hash,
      status: "UNKNOWN",
      ledger: info.ledger,
      error_message: envelopeMismatch.slice(0, 500),
    });
    return;
  }
  await deps.store.upsertFundTransaction({
    request_id: row.id,
    tx_hash: hash,
    status: "CONFIRMED",
    ledger: info.ledger,
    error_message: null,
  });
}

interface VerifiedConfirmedTx {
  txHash: string;
  ledger: number | null;
  closedAtUnixSeconds: number | null;
}

async function findVerifiedFundingTx(
  deps: EscrowFundingServiceDeps,
  row: StoredRequestRow,
  expected: CreateRequestTxExpectation,
  candidateHashes: string[],
): Promise<{
  verified: VerifiedConfirmedTx | null;
  unresolvedEnvelope: boolean;
}> {
  let unresolvedEnvelope = false;

  for (const hash of candidateHashes) {
    let info: TxLookupInfo;
    try {
      info = await deps.chain.getTransactionInfo(hash);
    } catch {
      continue;
    }
    if (!info.found) continue;
    if (!info.success) {
      await markChainTxFromLookup(deps, row, hash, info);
      continue;
    }
    const envelopeCheck = info.envelopeXdr
      ? verifyCreateRequestTxEnvelope(info.envelopeXdr, expected)
      : {
          ok: false as const,
          reason: "RPC/Horizon did not return envelope XDR.",
        };
    if (!envelopeCheck.ok) {
      unresolvedEnvelope = true;
      await markChainTxFromLookup(deps, row, hash, info, envelopeCheck.reason);
      continue;
    }
    if (envelopeCheck.txHash !== hash.toLowerCase()) {
      unresolvedEnvelope = true;
      await markChainTxFromLookup(
        deps,
        row,
        hash,
        info,
        "Envelope hash differs from transaction lookup hash.",
      );
      continue;
    }
    return {
      verified: {
        txHash: hash.toLowerCase(),
        ledger: info.ledger,
        closedAtUnixSeconds: info.closedAtUnixSeconds,
      },
      unresolvedEnvelope,
    };
  }

  return { verified: null, unresolvedEnvelope };
}

async function syncCore(
  deps: EscrowFundingServiceDeps,
  row: StoredRequestRow,
  options: CoreSyncOptions,
): Promise<FundingSyncResult> {
  const nowUnixSeconds =
    options.nowUnixSeconds ?? deps.now?.() ?? defaultNowUnixSeconds();
  const nowIso = isoFromUnix(nowUnixSeconds);

  const metadataIntact = await verifyRowMetadataIntegrity(
    deps,
    row,
    nowUnixSeconds,
  );
  if (!metadataIntact) {
    const flagged: StoredRequestRow = {
      ...row,
      status: "RECONCILIATION_REQUIRED",
    };
    return {
      outcome: "reconciliation_required",
      chainEscrowStatus: "NOT_CREATED",
      request: toFundingRowSnapshot(flagged),
      submittedTxHash: null,
      confirmedTxHash: null,
      confirmedLedger: null,
      contractTokenBalanceStroops: null,
      message:
        "Stored request fields do not match the committed metadata hash. Automatic funding is blocked until reconciled.",
      retryable: false,
    };
  }

  const expected = buildExpectation(row, deps.contractId);
  const { record, latestLedger } = await deps.chain.simulateGetRequest({
    contractId: deps.contractId,
    chainRequestId: row.chain_request_id,
    sourceAddress: row.requester_wallet,
  });
  const chainEscrowStatus = classifyChainEscrow(record, row, expected);

  const txRows = await deps.store.listFundTransactions(row.id);
  const explicitHashes = options.txHash ? [options.txHash] : [];

  if (
    chainEscrowStatus === "MISMATCH" ||
    chainEscrowStatus === "SETTLED_OTHER"
  ) {
    const updated = await deps.store.updateRequest(row.id, {
      status: PRESERVE_LIFECYCLE_STATUSES.has(row.status)
        ? row.status
        : "RECONCILIATION_REQUIRED",
      last_synced_at: nowIso,
    });
    return {
      outcome: "reconciliation_required",
      chainEscrowStatus,
      request: toFundingRowSnapshot(
        updated ?? { ...row, last_synced_at: nowIso },
      ),
      submittedTxHash: options.txHash ?? null,
      confirmedTxHash: row.funding_tx_hash,
      confirmedLedger: null,
      contractTokenBalanceStroops: await readContractBalanceSafe(deps, row),
      message:
        chainEscrowStatus === "MISMATCH"
          ? "On-chain escrow exists for this chain_request_id with parameters that do not match the database row. Automatic funding is blocked."
          : `On-chain escrow is already in terminal/settled state (${record?.status ?? "unknown"}) while the database has not recorded payout/refund. Escrow funding will not overwrite it.`,
      retryable: false,
    };
  }

  if (chainEscrowStatus === "FUNDED" && record) {
    const candidateHashes = sortCandidateHashes(txRows, [
      ...explicitHashes,
      ...(row.funding_tx_hash ? [row.funding_tx_hash] : []),
    ]);
    const found = await findVerifiedFundingTx(
      deps,
      row,
      expected,
      candidateHashes,
    );

    let verified = found.verified;
    if (!verified) {
      const eventTxHash = await deps.chain.findCreateRequestTxHashByEvent({
        contractId: deps.contractId,
        chainRequestId: row.chain_request_id,
        referenceLedger: latestLedger,
      });
      if (eventTxHash) {
        const eventLookup = await findVerifiedFundingTx(deps, row, expected, [
          eventTxHash,
        ]);
        verified = eventLookup.verified;
      }
    }

    const contractTokenBalanceStroops = await readContractBalanceSafe(
      deps,
      row,
    );

    if (!verified) {
      if (row.status === "OPEN" && row.funding_tx_hash) {
        await deps.store.upsertFundTransaction({
          request_id: row.id,
          tx_hash: row.funding_tx_hash,
          status: "CONFIRMED",
          ledger: null,
          error_message: null,
        });
        return {
          outcome: "confirmed",
          chainEscrowStatus: "FUNDED",
          request: toFundingRowSnapshot({
            ...row,
            last_synced_at: nowIso,
          }),
          submittedTxHash: row.funding_tx_hash,
          confirmedTxHash: row.funding_tx_hash,
          confirmedLedger: null,
          contractTokenBalanceStroops,
          message:
            "Escrow is funded on-chain and database is already OPEN with a recorded funding hash.",
          retryable: false,
        };
      }
      const updated = await deps.store.updateRequest(row.id, {
        status: PRESERVE_LIFECYCLE_STATUSES.has(row.status)
          ? row.status
          : "FUNDING_PENDING",
        last_synced_at: nowIso,
        contract_id: deps.contractId,
      });
      return {
        outcome: "pending",
        chainEscrowStatus: "FUNDED",
        request: toFundingRowSnapshot(
          updated ?? { ...row, status: "FUNDING_PENDING" },
        ),
        submittedTxHash: options.txHash ?? row.funding_tx_hash,
        confirmedTxHash: null,
        confirmedLedger: null,
        contractTokenBalanceStroops,
        message:
          "Escrow is funded on-chain; retrieving the verified funding transaction hash before opening the request.",
        retryable: false,
      };
    }

    let referenceNow = nowUnixSeconds;
    if (Math.abs(expected.expiresAtUnixSeconds - nowUnixSeconds) <= 120) {
      referenceNow =
        (await deps.chain.getLatestLedgerCloseTimeUnixSeconds()) ??
        verified.closedAtUnixSeconds ??
        nowUnixSeconds;
    } else if (verified.closedAtUnixSeconds !== null) {
      referenceNow = verified.closedAtUnixSeconds;
    }

    const nextStatus = PRESERVE_LIFECYCLE_STATUSES.has(row.status)
      ? row.status
      : referenceNow > expected.expiresAtUnixSeconds
        ? "EXPIRED"
        : "OPEN";

    await deps.store.upsertFundTransaction({
      request_id: row.id,
      tx_hash: verified.txHash,
      status: "CONFIRMED",
      ledger: verified.ledger,
      error_message: null,
    });

    const updated = await deps.store.updateRequest(row.id, {
      status: nextStatus,
      contract_id: deps.contractId,
      funding_tx_hash: verified.txHash,
      last_synced_at: nowIso,
    });

    const fresh = updated ?? row;
    return {
      outcome: "confirmed",
      chainEscrowStatus: "FUNDED",
      request: toFundingRowSnapshot(fresh),
      submittedTxHash: verified.txHash,
      confirmedTxHash: verified.txHash,
      confirmedLedger: verified.ledger,
      contractTokenBalanceStroops,
      message:
        nextStatus === "EXPIRED"
          ? "Escrow funding confirmed on-chain, and the request expiry time has now passed."
          : "Escrow funding confirmed on-chain. Exact reward is held in escrow and the request is now OPEN.",
      retryable: false,
    };
  }

  if (row.funding_tx_hash) {
    let info: TxLookupInfo | null = null;
    try {
      info = await deps.chain.getTransactionInfo(row.funding_tx_hash);
    } catch {
      info = null;
    }
    if (info && info.found && info.success) {
      return {
        outcome: "pending",
        chainEscrowStatus: "NOT_CREATED",
        request: toFundingRowSnapshot(row),
        submittedTxHash: row.funding_tx_hash,
        confirmedTxHash: null,
        confirmedLedger: info.ledger,
        contractTokenBalanceStroops: await readContractBalanceSafe(deps, row),
        message:
          "A confirmed funding transaction hash is recorded, but the latest RPC read returned an empty escrow entry. Retrying is paused to prevent double-funding.",
        retryable: false,
      };
    }
    if (info) {
      await markChainTxFromLookup(deps, row, row.funding_tx_hash, info);
      const updated = await deps.store.updateRequest(row.id, {
        status: info.found ? "FUNDING_FAILED" : row.status,
        funding_tx_hash: info.found ? null : row.funding_tx_hash,
        last_synced_at: nowIso,
      });
      if (info.found) {
        return {
          outcome: "failed",
          chainEscrowStatus: "NOT_CREATED",
          request: toFundingRowSnapshot(updated ?? row),
          submittedTxHash: row.funding_tx_hash,
          confirmedTxHash: null,
          confirmedLedger: null,
          contractTokenBalanceStroops: await readContractBalanceSafe(deps, row),
          message:
            "The previously recorded funding transaction failed on-chain and was not credited as funded.",
          retryable: true,
        };
      }
    }
  }

  const inspectHashes = sortCandidateHashes(txRows, explicitHashes);
  let hasActiveInFlightTx = false;
  let firstInFlightHash: string | null = null;
  let hadFailure = false;
  let firstFailureHash: string | null = null;
  let hadSucceededButNotInState = false;
  let succeededHash: string | null = null;

  for (const hash of inspectHashes) {
    let info: TxLookupInfo;
    try {
      info = await deps.chain.getTransactionInfo(hash);
    } catch {
      hasActiveInFlightTx = true;
      if (!firstInFlightHash) firstInFlightHash = hash;
      continue;
    }

    if (!info.found) {
      const storedTx = txRows.find(
        (item) => item.tx_hash.toLowerCase() === hash,
      );
      const createdMs = storedTx
        ? Date.parse(storedTx.created_at)
        : nowUnixSeconds * 1000;
      const ageSeconds = Number.isFinite(createdMs)
        ? nowUnixSeconds - Math.floor(createdMs / 1000)
        : 0;

      if (
        options.rejectedSubmissionHash === hash &&
        options.rejectedSubmissionDetail
      ) {
        await deps.store.upsertFundTransaction({
          request_id: row.id,
          tx_hash: hash,
          status: "FAILED",
          ledger: null,
          error_message:
            `RPC rejected submission (not found on chain): ${options.rejectedSubmissionDetail}`.slice(
              0,
              480,
            ),
        });
        hadFailure = true;
        if (!firstFailureHash) firstFailureHash = hash;
        continue;
      }

      if (ageSeconds < TX_NOT_FOUND_GRACE_SECONDS) {
        hasActiveInFlightTx = true;
        if (!firstInFlightHash) firstInFlightHash = hash;
      } else {
        await deps.store.upsertFundTransaction({
          request_id: row.id,
          tx_hash: hash,
          status: "FAILED",
          ledger: null,
          error_message:
            "Transaction not found on RPC or Horizon after the inclusion timeout window.",
        });
        hadFailure = true;
        if (!firstFailureHash) firstFailureHash = hash;
      }
      continue;
    }

    if (!info.success) {
      await markChainTxFromLookup(deps, row, hash, info);
      hadFailure = true;
      if (!firstFailureHash) firstFailureHash = hash;
      continue;
    }

    const envelopeCheck = info.envelopeXdr
      ? verifyCreateRequestTxEnvelope(info.envelopeXdr, expected)
      : {
          ok: false as const,
          reason: "Envelope XDR unavailable from RPC/Horizon.",
        };

    if (envelopeCheck.ok && envelopeCheck.txHash === hash.toLowerCase()) {
      hadSucceededButNotInState = true;
      succeededHash = hash;
      await deps.store.upsertFundTransaction({
        request_id: row.id,
        tx_hash: hash,
        status: "CONFIRMED",
        ledger: info.ledger,
        error_message: "Awaiting get_request visibility on Soroban RPC.",
      });
    } else {
      const mismatchReason = envelopeCheck.ok
        ? "Envelope hash differs from transaction lookup hash."
        : envelopeCheck.reason;
      await markChainTxFromLookup(deps, row, hash, info, mismatchReason);
    }
  }

  const contractTokenBalanceStroops = await readContractBalanceSafe(deps, row);

  const basePendingRequest = (patchStatus?: StoredRequestRow["status"]) =>
    toFundingRowSnapshot({
      ...row,
      status: patchStatus ?? row.status,
      last_synced_at: nowIso,
    });

  if (hadSucceededButNotInState) {
    if (
      !PRESERVE_LIFECYCLE_STATUSES.has(row.status) &&
      row.status !== "FUNDING_PENDING"
    ) {
      await deps.store.updateRequest(row.id, {
        status: "FUNDING_PENDING",
        last_synced_at: nowIso,
      });
    }
    return {
      outcome: "pending",
      chainEscrowStatus: "NOT_CREATED",
      request: basePendingRequest("FUNDING_PENDING"),
      submittedTxHash: succeededHash,
      confirmedTxHash: null,
      confirmedLedger: null,
      contractTokenBalanceStroops,
      message:
        "Funding transaction succeeded on Stellar Testnet; RPC contract-state view is still updating. Rechecking…",
      retryable: false,
    };
  }

  if (hasActiveInFlightTx) {
    if (
      (row.status === "DRAFT" || row.status === "FUNDING_FAILED") &&
      !PRESERVE_LIFECYCLE_STATUSES.has(row.status)
    ) {
      await deps.store.updateRequest(row.id, {
        status: "FUNDING_PENDING",
        last_synced_at: nowIso,
      });
    } else {
      await deps.store.updateRequest(row.id, { last_synced_at: nowIso });
    }
    return {
      outcome: "pending",
      chainEscrowStatus: "NOT_CREATED",
      request: basePendingRequest("FUNDING_PENDING"),
      submittedTxHash: firstInFlightHash ?? options.txHash ?? null,
      confirmedTxHash: null,
      confirmedLedger: null,
      contractTokenBalanceStroops,
      message:
        "Funding transaction is in flight or awaiting confirmation on Stellar Testnet. Retrying while pending is blocked.",
      retryable: false,
    };
  }

  if (options.cancelled === true) {
    if (PRESERVE_LIFECYCLE_STATUSES.has(row.status)) {
      return {
        outcome: "reconciliation_required",
        chainEscrowStatus: "NOT_CREATED",
        request: basePendingRequest(),
        submittedTxHash: null,
        confirmedTxHash: null,
        confirmedLedger: null,
        contractTokenBalanceStroops,
        message: "Cannot cancel a request that has already moved past funding.",
        retryable: false,
      };
    }
    const updated = await deps.store.updateRequest(row.id, {
      status: "DRAFT",
      last_synced_at: nowIso,
    });
    return {
      outcome: "cancelled",
      chainEscrowStatus: "NOT_CREATED",
      request: toFundingRowSnapshot(updated ?? row),
      submittedTxHash: null,
      confirmedTxHash: null,
      confirmedLedger: null,
      contractTokenBalanceStroops,
      message:
        "Signing was cancelled before broadcast. No transaction was submitted to the network and your wallet was not charged.",
      retryable: true,
    };
  }

  if (hadFailure) {
    const updated = await deps.store.updateRequest(row.id, {
      status: PRESERVE_LIFECYCLE_STATUSES.has(row.status)
        ? row.status
        : "FUNDING_FAILED",
      last_synced_at: nowIso,
    });
    return {
      outcome: "failed",
      chainEscrowStatus: "NOT_CREATED",
      request: toFundingRowSnapshot(updated ?? row),
      submittedTxHash: firstFailureHash,
      confirmedTxHash: null,
      confirmedLedger: null,
      contractTokenBalanceStroops,
      message:
        "The last funding transaction failed on-chain and is not funded. You can retry with a fresh wallet signature.",
      retryable: !PRESERVE_LIFECYCLE_STATUSES.has(row.status),
    };
  }

  const nextStatus =
    row.status === "FUNDING_PENDING" &&
    !options.skipStalePendingReset &&
    !PRESERVE_LIFECYCLE_STATUSES.has(row.status)
      ? "DRAFT"
      : row.status;
  const updated = await deps.store.updateRequest(row.id, {
    status: nextStatus,
    last_synced_at: nowIso,
  });
  const fresh = updated ?? { ...row, status: nextStatus };
  return {
    outcome: "ready_to_sign",
    chainEscrowStatus: "NOT_CREATED",
    request: toFundingRowSnapshot(fresh),
    submittedTxHash: null,
    confirmedTxHash: null,
    confirmedLedger: null,
    contractTokenBalanceStroops,
    message:
      fresh.status === "FUNDING_FAILED"
        ? "Funding previously failed and no transaction is currently pending on-chain. Ready to retry."
        : "Escrow is not funded on-chain and no transaction is pending. Ready to sign funding.",
    retryable: fresh.status !== "EXPIRED",
  };
}

export async function syncEscrowFunding(
  deps: EscrowFundingServiceDeps,
  input: { walletAddress: string; body: unknown },
): Promise<FundingSyncResult> {
  assertConfiguredContract(deps);
  if (!isPlainRecord(input.body)) {
    throw new FundingError(
      400,
      "invalid_request",
      "Request body must be a JSON object.",
    );
  }

  const rawRequestId = input.body.request_id;
  if (typeof rawRequestId !== "string" || rawRequestId.length > 64) {
    throw new FundingError(
      400,
      "invalid_request_id",
      "request_id must be a UUID string.",
    );
  }
  if (!isRequestUuid(rawRequestId)) {
    throw new FundingError(
      400,
      "invalid_request_id",
      "request_id must be a valid UUID.",
    );
  }

  let txHash: string | null = null;
  if (input.body.tx_hash !== undefined && input.body.tx_hash !== null) {
    if (
      typeof input.body.tx_hash !== "string" ||
      !isTxHash(input.body.tx_hash)
    ) {
      throw new FundingError(
        400,
        "invalid_tx_hash",
        "tx_hash must be a 64-character hex transaction hash.",
      );
    }
    txHash = input.body.tx_hash.toLowerCase();
  }

  const cancelled = input.body.cancelled === true;
  const submissionError =
    txHash &&
    typeof input.body.submission_error === "string" &&
    input.body.submission_error.trim().length > 0
      ? input.body.submission_error.trim().slice(0, 240)
      : null;

  const row = await loadOwnedRequest(deps, input.walletAddress, rawRequestId);

  if (row.contract_id && row.contract_id !== deps.contractId) {
    const updated = await deps.store.updateRequest(row.id, {
      status: "RECONCILIATION_REQUIRED",
      last_synced_at: isoFromUnix(deps.now?.() ?? defaultNowUnixSeconds()),
    });
    return {
      outcome: "reconciliation_required",
      chainEscrowStatus: "NOT_CREATED",
      request: toFundingRowSnapshot(updated ?? row),
      submittedTxHash: txHash,
      confirmedTxHash: null,
      confirmedLedger: null,
      contractTokenBalanceStroops: null,
      message:
        "Stored contract_id differs from the server's configured escrow contract. Automatic reconciliation is blocked.",
      retryable: false,
    };
  }

  if (txHash) {
    await deps.store.upsertFundTransaction({
      request_id: row.id,
      tx_hash: txHash,
      status: "SUBMITTED",
    });
  }

  return syncCore(deps, row, {
    txHash,
    cancelled,
    nowUnixSeconds: deps.now?.() ?? defaultNowUnixSeconds(),
    rejectedSubmissionHash: submissionError ? txHash : null,
    rejectedSubmissionDetail: submissionError,
  });
}

export async function prepareEscrowFunding(
  deps: EscrowFundingServiceDeps,
  input: { walletAddress: string; body: unknown },
): Promise<FundingPrepareResult> {
  assertConfiguredContract(deps);
  if (!isPlainRecord(input.body)) {
    throw new FundingError(
      400,
      "invalid_request",
      "Request body must be a JSON object.",
    );
  }

  const nowUnixSeconds = deps.now?.() ?? defaultNowUnixSeconds();
  let row: StoredRequestRow;

  const hasExistingId =
    input.body.request_id !== undefined &&
    input.body.request_id !== null &&
    input.body.request_id !== "";

  if (hasExistingId) {
    if (!isRequestUuid(input.body.request_id)) {
      throw new FundingError(
        400,
        "invalid_request_id",
        "request_id must be a valid UUID.",
      );
    }
    row = await loadOwnedRequest(
      deps,
      input.walletAddress,
      input.body.request_id as string,
    );
    if (row.contract_id && row.contract_id !== deps.contractId) {
      throw new FundingError(
        409,
        "reconciliation_required",
        "Stored contract_id does not match the configured server escrow contract.",
        { requestId: row.id },
      );
    }
  } else {
    if (input.body.draft === undefined) {
      throw new FundingError(
        400,
        "invalid_draft",
        "Provide either an existing request_id or draft fields.",
      );
    }
    const validated = validateFundingDraft(input.body.draft, nowUnixSeconds);
    if (!validated.ok) {
      throw new FundingError(400, "invalid_draft", validated.message);
    }

    const draft = validated.value;
    const chainRequestId = generateChainRequestIdHex();
    const metadataHash = await computeRowMetadataHash({
      chain_request_id: chainRequestId,
      title: draft.title,
      question: draft.question,
      category: draft.category,
      place_name: draft.place_name,
      location_description: draft.location_description,
      latitude: draft.latitude,
      longitude: draft.longitude,
      radius_meters: draft.radius_meters,
      evidence_guidance: draft.evidence_guidance,
      reward_stroops: draft.rewardStroopsBigInt,
      expires_at: draft.expires_at,
    });

    row = await deps.store.insertRequest({
      chain_request_id: chainRequestId,
      requester_wallet: input.walletAddress,
      title: draft.title,
      question: draft.question,
      category: draft.category,
      place_name: draft.place_name,
      location_description: draft.location_description,
      latitude: draft.latitude,
      longitude: draft.longitude,
      radius_meters: draft.radius_meters,
      evidence_guidance: draft.evidence_guidance,
      reward_stroops: Number(draft.rewardStroopsBigInt),
      expires_at: draft.expires_at,
      metadata_hash: metadataHash,
      status: "DRAFT",
      contract_id: deps.contractId,
      funding_tx_hash: null,
      last_synced_at: null,
    });
  }

  try {
    return await prepareRowOnChain(deps, row, nowUnixSeconds);
  } catch (err) {
    if (err instanceof FundingError && !err.requestId) {
      throw new FundingError(err.status, err.code, err.message, {
        requestId: row.id,
      });
    }
    throw err;
  }
}

async function prepareRowOnChain(
  deps: EscrowFundingServiceDeps,
  initialRow: StoredRequestRow,
  nowUnixSeconds: number,
): Promise<FundingPrepareResult> {
  let row = initialRow;
  const preSync = await syncCore(deps, row, {
    cancelled: false,
    nowUnixSeconds,
    skipStalePendingReset: true,
  });
  const refreshedRow = await deps.store.findRequestById(row.id);
  if (!refreshedRow) {
    throw new FundingError(
      500,
      "persistence_error",
      "Request row disappeared.",
    );
  }
  row = refreshedRow;

  if (preSync.outcome === "confirmed") {
    return {
      mode: "already_confirmed",
      request: preSync.request,
      unsigned_xdr: null,
      network_passphrase: TESTNET_NETWORK_PASSPHRASE,
      contract_id: deps.contractId,
      estimated_fee_stroops: null,
      message:
        "Escrow is already funded on-chain. No new transaction was built, so the request cannot be double-funded.",
    };
  }

  if (preSync.outcome === "pending") {
    throw new FundingError(409, "funding_in_progress", preSync.message);
  }

  if (preSync.outcome === "reconciliation_required") {
    throw new FundingError(409, "reconciliation_required", preSync.message);
  }

  if (PRESERVE_LIFECYCLE_STATUSES.has(row.status)) {
    throw new FundingError(
      409,
      "invalid_request",
      "This request is already past the funding stage.",
    );
  }

  const expected = buildExpectation(row, deps.contractId);
  if (expected.expiresAtUnixSeconds <= nowUnixSeconds) {
    await deps.store.updateRequest(row.id, {
      status: "FUNDING_FAILED",
      last_synced_at: isoFromUnix(nowUnixSeconds),
    });
    throw new FundingError(
      400,
      "expired_unfunded",
      "This request's expiry has already passed. Create a new request with a future expiry date.",
    );
  }

  const prepared = await deps.chain.buildPreparedCreateRequestXdr({
    contractId: deps.contractId,
    requester: row.requester_wallet,
    chainRequestId: row.chain_request_id,
    rewardStroops: expected.rewardStroops,
    expiresAtUnixSeconds: expected.expiresAtUnixSeconds,
    metadataHashHex: row.metadata_hash,
  });

  const envelopeCheck = verifyCreateRequestTxEnvelope(
    prepared.unsignedXdr,
    expected,
    TESTNET_NETWORK_PASSPHRASE,
  );
  if (!envelopeCheck.ok) {
    throw new FundingError(
      502,
      "prepare_failed",
      `Prepared transaction failed parameter verification: ${envelopeCheck.reason}`,
    );
  }

  const updated =
    (await deps.store.updateRequest(row.id, {
      status: "FUNDING_PENDING",
      contract_id: deps.contractId,
      last_synced_at: isoFromUnix(nowUnixSeconds),
    })) ?? row;

  return {
    mode: "sign_required",
    request: toFundingRowSnapshot(updated),
    unsigned_xdr: prepared.unsignedXdr,
    network_passphrase: TESTNET_NETWORK_PASSPHRASE,
    contract_id: deps.contractId,
    estimated_fee_stroops: prepared.feeStroops,
    message:
      "Prepared create_request transaction is ready for requester signature on Stellar Testnet.",
  };
}
