import "server-only";

import {
  FundingError,
  computeRowMetadataHash,
  isChainRequestId,
  isContractId,
  isTxHash,
} from "../../funding/shared";
import type {
  StoredChainTransaction,
  StoredRequestRow,
} from "../../funding/store-types";
import type { TxLookupInfo } from "../../funding/chain-gateway";
import type { OnChainEscrowRecord } from "../../funding/tx";
import { TESTNET_NETWORK_PASSPHRASE } from "../../wallet/constants";
import type { SettlementChainGateway } from "../chain-gateway";
import {
  SETTLEMENT_TX_NOT_FOUND_GRACE_SECONDS,
  SettlementError,
  isSettlementAccount,
  isSettlementAction,
  isUuidString,
  type PayoutExpectation,
  type RefundExpectation,
  type SettlementAction,
  type SettlementPrepareResult,
  type SettlementRowSnapshot,
  type SettlementSyncResult,
} from "../shared";
import type { SettlementStore } from "./store-types";
import {
  verifyRefundExpiredTxEnvelope,
  verifyReleaseRewardTxEnvelope,
} from "../tx";

export interface SettlementServiceDeps {
  store: SettlementStore;
  chain: SettlementChainGateway;
  contractId: string;
  now?: () => number;
}

interface CoreSyncOptions {
  txHash?: string | null;
  cancelled?: boolean;
  nowUnixSeconds?: number;
  submissionId?: string | null;
  rejectedSubmissionHash?: string | null;
  rejectedSubmissionDetail?: string | null;
  allowOppositeSync?: boolean;
}

const TERMINAL_REQUEST_STATUSES = new Set([
  "PAID",
  "REFUNDED",
  "PAYOUT_PENDING",
  "REFUND_PENDING",
]);

const STATUS_RANK: Record<StoredChainTransaction["status"], number> = {
  SUBMITTED: 0,
  UNKNOWN: 1,
  FAILED: 2,
  CONFIRMED: 3,
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultNowUnixSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function isoFromUnix(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString();
}

function toSnapshot(row: StoredRequestRow): SettlementRowSnapshot {
  return {
    id: row.id,
    chain_request_id: row.chain_request_id,
    requester_wallet: row.requester_wallet,
    title: row.title,
    reward_stroops: BigInt(String(row.reward_stroops)).toString(),
    expires_at: new Date(Date.parse(row.expires_at)).toISOString(),
    metadata_hash: row.metadata_hash,
    status: row.status,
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

function assertConfiguredContract(deps: SettlementServiceDeps): void {
  if (!isContractId(deps.contractId)) {
    throw new SettlementError(
      503,
      "contract_not_configured",
      "Escrow contract ID is not configured on the server.",
    );
  }
}

async function loadOwnedRequest(
  deps: SettlementServiceDeps,
  walletAddress: string,
  requestId: string,
): Promise<StoredRequestRow> {
  const row = await deps.store.findRequestById(requestId);
  if (!row) {
    throw new SettlementError(404, "not_found", "Request was not found.");
  }
  if (row.requester_wallet !== walletAddress) {
    throw new SettlementError(
      403,
      "forbidden",
      "Only the original requester wallet can settle this request.",
    );
  }
  return row;
}

function parseRequestBody(body: unknown): {
  action: SettlementAction;
  requestId: string;
  submissionId: string | null;
  txHash: string | null;
} {
  if (!isPlainRecord(body)) {
    throw new SettlementError(
      400,
      "invalid_request",
      "Request body must be a JSON object.",
    );
  }
  if (!isSettlementAction(body.action)) {
    throw new SettlementError(
      400,
      "invalid_request",
      "action must be PAYOUT or REFUND.",
    );
  }
  if (!isUuidString(body.request_id)) {
    throw new SettlementError(
      400,
      "invalid_request_id",
      "request_id must be a valid UUID.",
    );
  }
  let submissionId: string | null = null;
  if (body.submission_id !== undefined && body.submission_id !== null) {
    if (!isUuidString(body.submission_id)) {
      throw new SettlementError(
        400,
        "invalid_submission_id",
        "submission_id must be a valid UUID.",
      );
    }
    submissionId = body.submission_id;
  }
  let txHash: string | null = null;
  if (body.tx_hash !== undefined && body.tx_hash !== null) {
    if (!isTxHash(body.tx_hash)) {
      throw new SettlementError(
        400,
        "invalid_tx_hash",
        "tx_hash must be a 64-character hex transaction hash.",
      );
    }
    txHash = body.tx_hash.toLowerCase();
  }
  return {
    action: body.action,
    requestId: body.request_id,
    submissionId,
    txHash,
  };
}

async function resolveExpectedContributor(
  deps: SettlementServiceDeps,
  row: StoredRequestRow,
  submissionId?: string | null,
): Promise<string | null> {
  if (submissionId) {
    const submission = await deps.store.findSubmissionById(submissionId);
    if (submission && submission.request_id === row.id) {
      return submission.contributor_wallet;
    }
  }
  if (row.selected_submission_id) {
    const submission = await deps.store.findSubmissionById(
      row.selected_submission_id,
    );
    if (submission && submission.request_id === row.id) {
      return submission.contributor_wallet;
    }
  }
  const submissions = await deps.store.listRequestSubmissions(row.id);
  const selected = submissions.find(
    (item) => item.status === "SELECTED" || item.status === "PAID",
  );
  return selected?.contributor_wallet ?? null;
}

function expectedParams(row: StoredRequestRow): {
  rewardStroops: bigint;
  expiresAtUnixSeconds: number;
} {
  if (!isChainRequestId(row.chain_request_id)) {
    throw new SettlementError(
      409,
      "reconciliation_required",
      "Stored chain_request_id is invalid.",
    );
  }
  const rewardStroops = BigInt(String(row.reward_stroops));
  const expiresMs = Date.parse(row.expires_at);
  if (rewardStroops <= 0n || !Number.isFinite(expiresMs)) {
    throw new SettlementError(
      409,
      "reconciliation_required",
      "Stored reward or expiry is invalid.",
    );
  }
  return {
    rewardStroops,
    expiresAtUnixSeconds: Math.floor(expiresMs / 1000),
  };
}

function chainMatchesRow(
  record: OnChainEscrowRecord,
  row: StoredRequestRow,
  contractId: string,
): boolean {
  const expected = expectedParams(row);
  return (
    record.requester === row.requester_wallet &&
    record.rewardAmountStroops === expected.rewardStroops &&
    record.expiresAtUnixSeconds === expected.expiresAtUnixSeconds &&
    record.metadataHashHex.toLowerCase() === row.metadata_hash.toLowerCase() &&
    (!row.contract_id || row.contract_id === contractId)
  );
}

function verifySettlementEnvelope(
  action: SettlementAction,
  envelopeXdr: string,
  row: StoredRequestRow,
  contractId: string,
  contributor: string | null,
): { ok: true; txHash: string } | { ok: false; reason: string } {
  if (action === "PAYOUT") {
    if (!contributor) {
      return { ok: false, reason: "Contributor is required for payout." };
    }
    const expected: PayoutExpectation = {
      sourceAddress: row.requester_wallet,
      contractId,
      chainRequestId: row.chain_request_id.toLowerCase(),
      contributor,
    };
    return verifyReleaseRewardTxEnvelope(
      envelopeXdr,
      expected,
      TESTNET_NETWORK_PASSPHRASE,
    );
  }
  const expected: RefundExpectation = {
    sourceAddress: row.requester_wallet,
    contractId,
    chainRequestId: row.chain_request_id.toLowerCase(),
  };
  return verifyRefundExpiredTxEnvelope(
    envelopeXdr,
    expected,
    TESTNET_NETWORK_PASSPHRASE,
  );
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
  const sorted = [...txRows].sort(
    (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status],
  );
  for (const row of sorted) push(row.tx_hash);
  return ordered.slice(0, 25);
}

async function upsertSettlementTx(
  deps: SettlementServiceDeps,
  row: StoredRequestRow,
  action: SettlementAction,
  hash: string,
  status: StoredChainTransaction["status"],
  ledger?: number | null,
  errorMessage?: string | null,
): Promise<void> {
  await deps.store.upsertFundTransaction({
    request_id: row.id,
    tx_hash: hash,
    operation: action,
    status,
    ledger: ledger ?? null,
    error_message: errorMessage ?? null,
  });
}

async function resolvePayoutContributor(
  deps: SettlementServiceDeps,
  row: StoredRequestRow,
  chainContributor: string | null,
  submissionId?: string | null,
): Promise<
  | { ok: true; submissionId: string; contributor: string }
  | {
      ok: false;
      code: "reconciliation_required" | "wrong_contributor";
      message: string;
    }
> {
  if (!chainContributor || !isSettlementAccount(chainContributor)) {
    return {
      ok: false,
      code: "reconciliation_required",
      message: "On-chain escrow is Paid without a valid contributor address.",
    };
  }
  if (chainContributor === row.requester_wallet) {
    return {
      ok: false,
      code: "reconciliation_required",
      message: "On-chain payout recipient matches the requester.",
    };
  }
  const submissions = await deps.store.listRequestSubmissions(row.id);
  const matching = submissions.filter(
    (item) => item.contributor_wallet === chainContributor,
  );
  if (matching.length === 0) {
    return {
      ok: false,
      code: "reconciliation_required",
      message:
        "On-chain payout recipient does not match any submission for this request.",
    };
  }
  if (submissionId) {
    const chosen = matching.find((item) => item.id === submissionId);
    if (!chosen) {
      return {
        ok: false,
        code: "wrong_contributor",
        message:
          "The selected submission's contributor does not match the on-chain payout recipient.",
      };
    }
    return { ok: true, submissionId: chosen.id, contributor: chainContributor };
  }
  return {
    ok: true,
    submissionId: matching[0].id,
    contributor: chainContributor,
  };
}

async function verifySettledTx(
  deps: SettlementServiceDeps,
  row: StoredRequestRow,
  action: SettlementAction,
  contributor: string | null,
  candidateHashes: string[],
  latestLedger: number,
): Promise<{ txHash: string; ledger: number | null } | null> {
  const checkHash = async (
    hash: string,
  ): Promise<{ txHash: string; ledger: number | null } | null> => {
    let info: TxLookupInfo;
    try {
      info = await deps.chain.getTransactionInfo(hash);
    } catch {
      return null;
    }
    if (!info.found || !info.success) return null;
    const envelopeCheck = info.envelopeXdr
      ? verifySettlementEnvelope(
          action,
          info.envelopeXdr,
          row,
          deps.contractId,
          contributor,
        )
      : { ok: false as const, reason: "Envelope XDR unavailable." };
    if (!envelopeCheck.ok || envelopeCheck.txHash !== hash.toLowerCase()) {
      return null;
    }
    return { txHash: hash.toLowerCase(), ledger: info.ledger };
  };

  for (const hash of candidateHashes) {
    const found = await checkHash(hash);
    if (found) return found;
  }

  const eventHash = await deps.chain.findSettlementTxHashByEvent({
    contractId: deps.contractId,
    chainRequestId: row.chain_request_id,
    eventName: action === "PAYOUT" ? "reward_released" : "expired_refunded",
    referenceLedger: latestLedger,
  });
  if (eventHash) {
    const found = await checkHash(eventHash);
    if (found) return found;
  }
  return null;
}

async function syncCore(
  deps: SettlementServiceDeps,
  row: StoredRequestRow,
  action: SettlementAction,
  options: CoreSyncOptions,
): Promise<SettlementSyncResult> {
  const nowUnixSeconds =
    options.nowUnixSeconds ?? deps.now?.() ?? defaultNowUnixSeconds();
  const nowIso = isoFromUnix(nowUnixSeconds);
  const targetStatus = action === "PAYOUT" ? "PAID" : "REFUNDED";
  const pendingStatus =
    action === "PAYOUT" ? "PAYOUT_PENDING" : "REFUND_PENDING";
  const failedStatus = action === "PAYOUT" ? "PAYOUT_FAILED" : "REFUND_FAILED";
  const reopenStatus = action === "PAYOUT" ? "OPEN" : "EXPIRED";

  const baseResult = (
    outcome: SettlementSyncResult["outcome"],
    message: string,
    overrides: Partial<SettlementSyncResult> = {},
  ): SettlementSyncResult => ({
    outcome,
    action,
    chainEscrowStatus: "NOT_CREATED",
    request: toSnapshot(row),
    submittedTxHash: options.txHash ?? null,
    confirmedTxHash: null,
    confirmedLedger: null,
    contributor: null,
    message,
    retryable: false,
    ...overrides,
  });

  const recomputedHash = await computeRowMetadataHash(row);
  if (recomputedHash.toLowerCase() !== row.metadata_hash.toLowerCase()) {
    return baseResult(
      "reconciliation_required",
      "Stored request fields do not match the committed metadata hash. Settlement is blocked.",
      { chainEscrowStatus: "MISMATCH" },
    );
  }

  const { record, latestLedger } = await deps.chain.simulateGetRequest({
    contractId: deps.contractId,
    chainRequestId: row.chain_request_id,
    sourceAddress: row.requester_wallet,
  });

  if (!record) {
    return baseResult(
      "reconciliation_required",
      "Escrow entry is not present on-chain for this request.",
      { chainEscrowStatus: "NOT_CREATED" },
    );
  }
  if (!chainMatchesRow(record, row, deps.contractId)) {
    return baseResult(
      "reconciliation_required",
      "On-chain escrow parameters do not match the stored request. Settlement is blocked.",
      { chainEscrowStatus: "MISMATCH" },
    );
  }

  const chainEscrowStatus: SettlementSyncResult["chainEscrowStatus"] =
    record.status === "Funded"
      ? "FUNDED"
      : record.status === "Paid"
        ? "PAID"
        : "REFUNDED";

  const txRows = await deps.store.listChainTransactions(row.id, action);
  const candidateHashes = sortCandidateHashes(txRows, [
    ...(options.txHash ? [options.txHash] : []),
    ...(action === "PAYOUT" && row.payout_tx_hash ? [row.payout_tx_hash] : []),
    ...(action === "REFUND" && row.refund_tx_hash ? [row.refund_tx_hash] : []),
  ]);

  if (chainEscrowStatus === targetStatus) {
    let contributor: string | null = null;
    let selectedSubmissionId: string | null = null;
    if (action === "PAYOUT") {
      const resolved = await resolvePayoutContributor(
        deps,
        row,
        record.contributor,
        options.submissionId,
      );
      if (!resolved.ok) {
        return baseResult("reconciliation_required", resolved.message, {
          chainEscrowStatus,
          request: toSnapshot({ ...row, last_synced_at: nowIso }),
        });
      }
      contributor = resolved.contributor;
      selectedSubmissionId = resolved.submissionId;
    }

    const verified = await verifySettledTx(
      deps,
      row,
      action,
      contributor,
      candidateHashes,
      latestLedger,
    );
    if (!verified) {
      return baseResult(
        "pending",
        "Escrow is settled on-chain; retrieving the verified settlement transaction hash before finalizing the receipt.",
        {
          chainEscrowStatus,
          contributor,
          request: toSnapshot({
            ...row,
            status: pendingStatus,
            last_synced_at: nowIso,
          }),
        },
      );
    }

    await upsertSettlementTx(
      deps,
      row,
      action,
      verified.txHash,
      "CONFIRMED",
      verified.ledger,
    );
    const updated = await deps.store.updateRequest(row.id, {
      status: targetStatus,
      ...(action === "PAYOUT"
        ? {
            payout_tx_hash: verified.txHash,
            selected_submission_id: selectedSubmissionId,
          }
        : { refund_tx_hash: verified.txHash }),
      last_synced_at: nowIso,
    });

    if (action === "PAYOUT") {
      const submissions = await deps.store.listRequestSubmissions(row.id);
      for (const submission of submissions) {
        const next =
          submission.id === selectedSubmissionId ? "PAID" : "NOT_SELECTED";
        if (submission.status !== next) {
          await deps.store.updateSubmissionStatus(submission.id, next);
        }
      }
    }

    const fresh = updated ?? {
      ...row,
      status: targetStatus as StoredRequestRow["status"],
      last_synced_at: nowIso,
    };
    return baseResult(
      "confirmed",
      action === "PAYOUT"
        ? "Payout confirmed on-chain. Exact reward was released to the selected contributor."
        : "Refund confirmed on-chain. Expired escrow reward was returned to the requester.",
      {
        chainEscrowStatus,
        request: toSnapshot(fresh),
        submittedTxHash: verified.txHash,
        confirmedTxHash: verified.txHash,
        confirmedLedger: verified.ledger,
        contributor,
      },
    );
  }

  const oppositeAction: SettlementAction =
    action === "PAYOUT" ? "REFUND" : "PAYOUT";
  const oppositeStatus = oppositeAction === "PAYOUT" ? "PAID" : "REFUNDED";
  if (chainEscrowStatus === oppositeStatus) {
    if (options.allowOppositeSync !== false && row.status !== oppositeStatus) {
      await syncCore(deps, row, oppositeAction, {
        nowUnixSeconds,
        allowOppositeSync: false,
      });
    }
    return baseResult(
      "reconciliation_required",
      `On-chain escrow is already ${oppositeStatus}; ${action} is not possible because payout and refund are mutually exclusive.`,
      {
        chainEscrowStatus,
        request: toSnapshot({ ...row, last_synced_at: nowIso }),
      },
    );
  }

  let hasActiveInFlightTx = false;
  let firstInFlightHash: string | null = null;
  let hadFailure = false;
  let firstFailureHash: string | null = null;
  let hadSucceededButNotInState = false;
  let succeededHash: string | null = null;

  for (const hash of candidateHashes) {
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
        await upsertSettlementTx(
          deps,
          row,
          action,
          hash,
          "FAILED",
          null,
          `RPC rejected submission (not found on chain): ${options.rejectedSubmissionDetail}`.slice(
            0,
            480,
          ),
        );
        hadFailure = true;
        if (!firstFailureHash) firstFailureHash = hash;
        continue;
      }
      if (ageSeconds < SETTLEMENT_TX_NOT_FOUND_GRACE_SECONDS) {
        hasActiveInFlightTx = true;
        if (!firstInFlightHash) firstInFlightHash = hash;
      } else {
        await upsertSettlementTx(
          deps,
          row,
          action,
          hash,
          "FAILED",
          null,
          "Transaction not found on RPC or Horizon after the inclusion timeout window.",
        );
        hadFailure = true;
        if (!firstFailureHash) firstFailureHash = hash;
      }
      continue;
    }
    if (!info.success) {
      await upsertSettlementTx(
        deps,
        row,
        action,
        hash,
        "FAILED",
        info.ledger,
        info.failureDetail ?? "Transaction failed on-chain.",
      );
      hadFailure = true;
      if (!firstFailureHash) firstFailureHash = hash;
      continue;
    }
    const envelopeCheck = info.envelopeXdr
      ? verifySettlementEnvelope(
          action,
          info.envelopeXdr,
          row,
          deps.contractId,
          action === "PAYOUT"
            ? await resolveExpectedContributor(deps, row, options.submissionId)
            : null,
        )
      : { ok: false as const, reason: "Envelope XDR unavailable." };
    if (envelopeCheck.ok && envelopeCheck.txHash === hash.toLowerCase()) {
      hadSucceededButNotInState = true;
      succeededHash = hash;
      await upsertSettlementTx(
        deps,
        row,
        action,
        hash,
        "CONFIRMED",
        info.ledger,
        "Awaiting get_request visibility on Soroban RPC.",
      );
    } else {
      await upsertSettlementTx(
        deps,
        row,
        action,
        hash,
        "UNKNOWN",
        info.ledger,
        envelopeCheck.ok
          ? "Envelope hash differs from transaction lookup hash."
          : envelopeCheck.reason,
      );
    }
  }

  if (hadSucceededButNotInState) {
    const updated = await deps.store.updateRequest(row.id, {
      status: pendingStatus,
      last_synced_at: nowIso,
    });
    return baseResult(
      "pending",
      `${action === "PAYOUT" ? "Payout" : "Refund"} transaction succeeded on Stellar Testnet; RPC contract-state view is still updating. Rechecking…`,
      {
        chainEscrowStatus: "FUNDED",
        request: toSnapshot(updated ?? { ...row, status: pendingStatus }),
        submittedTxHash: succeededHash,
      },
    );
  }

  if (hasActiveInFlightTx) {
    const updated = TERMINAL_REQUEST_STATUSES.has(row.status)
      ? row
      : await deps.store.updateRequest(row.id, {
          status: pendingStatus,
          last_synced_at: nowIso,
        });
    return baseResult(
      "pending",
      `${action === "PAYOUT" ? "Payout" : "Refund"} is in flight on Stellar Testnet. Retrying while pending is blocked.`,
      {
        chainEscrowStatus: "FUNDED",
        request: toSnapshot(updated ?? { ...row, status: pendingStatus }),
        submittedTxHash: firstInFlightHash ?? options.txHash ?? null,
      },
    );
  }

  if (options.cancelled === true) {
    if (TERMINAL_REQUEST_STATUSES.has(row.status)) {
      return baseResult(
        "reconciliation_required",
        "Cannot cancel settlement for a request already in a terminal or pending state.",
        { chainEscrowStatus: "FUNDED" },
      );
    }
    return baseResult(
      "cancelled",
      "Signing was cancelled before broadcast. No transaction was submitted and no funds moved.",
      { chainEscrowStatus: "FUNDED" },
    );
  }

  if (hadFailure) {
    const updated = await deps.store.updateRequest(row.id, {
      status: failedStatus,
      last_synced_at: nowIso,
    });
    return baseResult(
      "failed",
      `The last ${action === "PAYOUT" ? "payout" : "refund"} transaction failed on-chain and did not move escrow funds. You can retry with a fresh signature.`,
      {
        chainEscrowStatus: "FUNDED",
        request: toSnapshot(updated ?? { ...row, status: failedStatus }),
        submittedTxHash: firstFailureHash,
        retryable: true,
      },
    );
  }

  const updated =
    row.status === pendingStatus || row.status === failedStatus
      ? await deps.store.updateRequest(row.id, {
          status: reopenStatus,
          last_synced_at: nowIso,
        })
      : await deps.store.updateRequest(row.id, { last_synced_at: nowIso });
  return baseResult(
    "ready_to_sign",
    row.status === pendingStatus
      ? "No settlement transaction is pending or confirmed on-chain. Status was reopened from the chain."
      : "Escrow is still Funded on-chain and no settlement transaction is pending. Ready to sign.",
    {
      chainEscrowStatus: "FUNDED",
      request: toSnapshot(updated ?? row),
    },
  );
}

export async function syncSettlement(
  deps: SettlementServiceDeps,
  input: { walletAddress: string; body: unknown },
): Promise<SettlementSyncResult> {
  assertConfiguredContract(deps);
  const parsed = parseRequestBody(input.body);
  const row = await loadOwnedRequest(
    deps,
    input.walletAddress,
    parsed.requestId,
  );
  if (row.contract_id && row.contract_id !== deps.contractId) {
    throw new SettlementError(
      409,
      "reconciliation_required",
      "Stored contract_id differs from the configured escrow contract.",
      { requestId: row.id },
    );
  }
  if (parsed.txHash) {
    await upsertSettlementTx(
      deps,
      row,
      parsed.action,
      parsed.txHash,
      "SUBMITTED",
    );
  }
  const submissionError =
    parsed.txHash &&
    isPlainRecord(input.body) &&
    typeof input.body.submission_error === "string" &&
    input.body.submission_error.trim().length > 0
      ? input.body.submission_error.trim().slice(0, 240)
      : null;
  const cancelled = isPlainRecord(input.body) && input.body.cancelled === true;
  return syncCore(deps, row, parsed.action, {
    nowUnixSeconds: deps.now?.() ?? defaultNowUnixSeconds(),
    txHash: parsed.txHash,
    submissionId: parsed.submissionId,
    cancelled,
    rejectedSubmissionHash: submissionError ? parsed.txHash : null,
    rejectedSubmissionDetail: submissionError,
  });
}

export async function prepareSettlement(
  deps: SettlementServiceDeps,
  input: { walletAddress: string; body: unknown },
): Promise<SettlementPrepareResult> {
  assertConfiguredContract(deps);
  const parsed = parseRequestBody(input.body);
  const row = await loadOwnedRequest(
    deps,
    input.walletAddress,
    parsed.requestId,
  );
  if (row.contract_id && row.contract_id !== deps.contractId) {
    throw new SettlementError(
      409,
      "reconciliation_required",
      "Stored contract_id differs from the configured escrow contract.",
      { requestId: row.id },
    );
  }

  const preSync = await syncCore(deps, row, parsed.action, {
    nowUnixSeconds: deps.now?.() ?? defaultNowUnixSeconds(),
    submissionId: parsed.submissionId,
  });
  const refreshed = await deps.store.findRequestById(row.id);
  if (!refreshed) {
    throw new SettlementError(
      500,
      "persistence_error",
      "Request row vanished.",
      {
        requestId: row.id,
      },
    );
  }

  if (
    preSync.outcome === "confirmed" &&
    preSync.request.status ===
      (parsed.action === "PAYOUT" ? "PAID" : "REFUNDED")
  ) {
    return {
      mode: "already_settled",
      action: parsed.action,
      request: preSync.request,
      unsigned_xdr: null,
      network_passphrase: TESTNET_NETWORK_PASSPHRASE,
      contract_id: deps.contractId,
      contributor: preSync.contributor,
      estimated_fee_stroops: null,
      message:
        "Escrow is already settled on-chain for this action. No new transaction was built.",
    };
  }
  if (preSync.outcome === "pending") {
    throw new SettlementError(409, "settlement_in_progress", preSync.message, {
      requestId: row.id,
    });
  }
  if (preSync.outcome === "reconciliation_required") {
    throw new SettlementError(409, "reconciliation_required", preSync.message, {
      requestId: row.id,
    });
  }

  const { expiresAtUnixSeconds } = expectedParams(refreshed);
  const ledgerNow =
    (await deps.chain.getLatestLedgerCloseTimeUnixSeconds()) ??
    deps.now?.() ??
    defaultNowUnixSeconds();

  let contributor: string | null = null;
  if (parsed.action === "PAYOUT") {
    if (!parsed.submissionId) {
      throw new SettlementError(
        400,
        "invalid_submission_id",
        "Select a submission before preparing payout.",
        { requestId: refreshed.id },
      );
    }
    const submission = await deps.store.findSubmissionById(parsed.submissionId);
    if (!submission || submission.request_id !== refreshed.id) {
      throw new SettlementError(
        404,
        "invalid_submission_id",
        "Submission was not found for this request.",
        { requestId: refreshed.id },
      );
    }
    if (
      submission.contributor_wallet === refreshed.requester_wallet ||
      !isSettlementAccount(submission.contributor_wallet)
    ) {
      throw new SettlementError(
        409,
        "wrong_contributor",
        "The selected submission has an invalid payout recipient.",
        { requestId: refreshed.id },
      );
    }
    if (submission.status === "PAID") {
      throw new SettlementError(
        409,
        "already_settled",
        "This submission has already been paid.",
        { requestId: refreshed.id },
      );
    }
    if (ledgerNow > expiresAtUnixSeconds) {
      throw new SettlementError(
        409,
        "expired_unpaid",
        "This request has expired on-chain. Payout is no longer possible; only the expired refund is available.",
        { requestId: refreshed.id },
      );
    }
    contributor = submission.contributor_wallet;
  } else {
    if (ledgerNow <= expiresAtUnixSeconds) {
      throw new SettlementError(
        409,
        "not_expired",
        "This request has not expired on-chain yet; refund is not available.",
        { requestId: refreshed.id },
      );
    }
  }

  let prepared;
  try {
    prepared =
      parsed.action === "PAYOUT" && contributor
        ? await deps.chain.buildPreparedReleaseRewardXdr({
            contractId: deps.contractId,
            requester: input.walletAddress,
            chainRequestId: refreshed.chain_request_id,
            contributor,
          })
        : await deps.chain.buildPreparedRefundExpiredXdr({
            contractId: deps.contractId,
            requester: input.walletAddress,
            chainRequestId: refreshed.chain_request_id,
          });
  } catch (err) {
    if (err instanceof FundingError) {
      throw new SettlementError(
        err.status as 400 | 502,
        "prepare_failed",
        err.message,
        {
          requestId: refreshed.id,
        },
      );
    }
    throw new SettlementError(
      502,
      "prepare_failed",
      "Soroban could not prepare the settlement transaction.",
      { requestId: refreshed.id },
    );
  }

  return {
    mode: "sign_required",
    action: parsed.action,
    request: toSnapshot(refreshed),
    unsigned_xdr: prepared.unsignedXdr,
    network_passphrase: TESTNET_NETWORK_PASSPHRASE,
    contract_id: deps.contractId,
    contributor,
    estimated_fee_stroops: prepared.feeStroops,
    message:
      parsed.action === "PAYOUT"
        ? "Prepared release_reward for the selected contributor. Verify the recipient and sign in Freighter."
        : "Prepared refund_expired for the requester. Sign in Freighter to reclaim expired escrow funds.",
  };
}
