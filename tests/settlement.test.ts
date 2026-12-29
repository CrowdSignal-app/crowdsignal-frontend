import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  Account,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
} from "@stellar/stellar-sdk";
import { computeRowMetadataHash } from "../lib/funding/shared";
import { transactionHashFromXdr } from "../lib/funding/tx";
import type {
  PreparedCreateRequestTx,
  TxLookupInfo,
} from "../lib/funding/chain-gateway";
import type {
  StoredChainTransaction,
  StoredRequestPatch,
  StoredRequestRow,
  UpsertFundTransactionInput,
} from "../lib/funding/store-types";
import type { OnChainEscrowRecord } from "../lib/funding/tx";
import type {
  PreparedSettlementTx,
  SettlementChainGateway,
} from "../lib/settlement/chain-gateway";
import {
  prepareSettlement,
  syncSettlement,
  type SettlementServiceDeps,
} from "../lib/settlement/server/service";
import { settlementErrorResponse } from "../lib/settlement/server/http";
import type {
  SettlementStore,
  StoredSubmissionSummary,
} from "../lib/settlement/server/store-types";
import {
  SettlementError,
  type SettlementRowSnapshot,
  type SettlementSyncResult,
} from "../lib/settlement/shared";
import {
  verifyRefundExpiredTxEnvelope,
  verifyReleaseRewardTxEnvelope,
} from "../lib/settlement/tx";
import {
  runSettlementFlow,
  syncSettlementStatus,
  type SettlementClientDeps,
} from "../lib/settlement/client";
import { TESTNET_NETWORK_PASSPHRASE } from "../lib/wallet/constants";

const CONTRACT_ID = "CDP5TLT7KDQX74OM2KFPR2DLCP3QK2ASPK6O4P4GZISPGTAOM27YYFF5";
const OTHER_CONTRACT_ID =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const REQUESTER = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 17));
const CONTRIBUTOR = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 18));
const OTHER_CONTRIBUTOR = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 19));
const NOW_UNIX = 1_800_000_000;
const CHAIN_REQUEST_ID = "ab".repeat(32);

function buildSettlementXdr(opts: {
  action: "PAYOUT" | "REFUND";
  source: string;
  contractId?: string;
  chainRequestId?: string;
  contributor?: string;
  sequence?: string;
  extraOp?: boolean;
  signWith?: Keypair;
}): string {
  const functionName =
    opts.action === "PAYOUT" ? "release_reward" : "refund_expired";
  const args =
    opts.action === "PAYOUT"
      ? [
          nativeToScVal(
            Buffer.from(opts.chainRequestId ?? CHAIN_REQUEST_ID, "hex"),
            {
              type: "bytes",
            },
          ),
          nativeToScVal(opts.contributor ?? CONTRIBUTOR.publicKey(), {
            type: "address",
          }),
        ]
      : [
          nativeToScVal(
            Buffer.from(opts.chainRequestId ?? CHAIN_REQUEST_ID, "hex"),
            {
              type: "bytes",
            },
          ),
        ];
  const builder = new TransactionBuilder(
    new Account(opts.source, opts.sequence ?? "1000"),
    { fee: "1000", networkPassphrase: TESTNET_NETWORK_PASSPHRASE },
  ).addOperation(
    Operation.invokeContractFunction({
      contract: opts.contractId ?? CONTRACT_ID,
      function: functionName,
      args,
    }),
  );
  if (opts.extraOp) {
    builder.addOperation(Operation.bumpSequence({ bumpTo: "9000000" }));
  }
  const tx = builder.setTimeout(180).build();
  if (opts.signWith) tx.sign(opts.signWith);
  return tx.toXDR();
}

class FakeSettlementStore implements SettlementStore {
  readonly rows = new Map<string, StoredRequestRow>();
  readonly submissions = new Map<string, StoredSubmissionSummary>();
  readonly txs: StoredChainTransaction[] = [];
  buildCount = 0;

  constructor(private readonly clockMs: () => number) {}

  private iso(): string {
    return new Date(this.clockMs()).toISOString();
  }

  async findRequestById(id: string): Promise<StoredRequestRow | null> {
    return this.rows.get(id) ?? null;
  }

  async insertRequest(values: {
    chain_request_id: string;
    requester_wallet: string;
    title: string;
    question: string;
    category: StoredRequestRow["category"];
    place_name: string;
    location_description: string | null;
    latitude: number | null;
    longitude: number | null;
    radius_meters: number | null;
    evidence_guidance: string | null;
    reward_stroops: number;
    expires_at: string;
    metadata_hash: string;
    status: StoredRequestRow["status"];
    contract_id: string | null;
    funding_tx_hash: string | null;
    last_synced_at: string | null;
  }): Promise<StoredRequestRow> {
    const nowIso = this.iso();
    const row: StoredRequestRow = {
      ...values,
      reward_stroops: String(values.reward_stroops),
      payout_tx_hash: null,
      refund_tx_hash: null,
      selected_submission_id: null,
      id: randomUUID(),
      created_at: nowIso,
      updated_at: nowIso,
    };
    this.rows.set(row.id, row);
    return { ...row };
  }

  async updateRequest(
    id: string,
    patch: StoredRequestPatch,
  ): Promise<StoredRequestRow | null> {
    const current = this.rows.get(id);
    if (!current) return null;
    const updated: StoredRequestRow = {
      ...current,
      ...patch,
      updated_at: this.iso(),
    };
    this.rows.set(id, updated);
    return { ...updated };
  }

  async listFundTransactions(
    requestUuid: string,
  ): Promise<StoredChainTransaction[]> {
    return this.txs.filter((tx) => tx.request_id === requestUuid);
  }

  async listChainTransactions(
    requestUuid: string,
    operation: "PAYOUT" | "REFUND",
  ): Promise<StoredChainTransaction[]> {
    return this.txs.filter(
      (tx) => tx.request_id === requestUuid && tx.operation === operation,
    );
  }

  async upsertFundTransaction(
    values: UpsertFundTransactionInput,
  ): Promise<StoredChainTransaction> {
    const hash = values.tx_hash.toLowerCase();
    const existing = this.txs.find((tx) => tx.tx_hash === hash);
    if (existing) {
      if (
        existing.request_id !== values.request_id ||
        existing.operation !== (values.operation ?? "FUND")
      ) {
        throw new SettlementError(409, "tx_hash_conflict", "hash conflict");
      }
      existing.status = values.status;
      existing.ledger = values.ledger ?? existing.ledger;
      existing.error_message = values.error_message ?? existing.error_message;
      return { ...existing };
    }
    const row: StoredChainTransaction = {
      id: randomUUID(),
      request_id: values.request_id,
      operation: values.operation ?? "FUND",
      tx_hash: hash,
      status: values.status,
      ledger: values.ledger ?? null,
      error_message: values.error_message ?? null,
      created_at: this.iso(),
    };
    this.txs.push(row);
    return { ...row };
  }

  async findSubmissionById(
    submissionId: string,
  ): Promise<StoredSubmissionSummary | null> {
    return this.submissions.get(submissionId) ?? null;
  }

  async listRequestSubmissions(
    requestId: string,
  ): Promise<StoredSubmissionSummary[]> {
    return Array.from(this.submissions.values()).filter(
      (item) => item.request_id === requestId,
    );
  }

  async updateSubmissionStatus(
    submissionId: string,
    status: StoredSubmissionSummary["status"],
  ): Promise<void> {
    const existing = this.submissions.get(submissionId);
    if (existing) this.submissions.set(submissionId, { ...existing, status });
  }

  addSubmission(
    requestId: string,
    contributorWallet: string,
    status: StoredSubmissionSummary["status"] = "SUBMITTED",
  ): StoredSubmissionSummary {
    const submission: StoredSubmissionSummary = {
      id: randomUUID(),
      request_id: requestId,
      contributor_wallet: contributorWallet,
      status,
    };
    this.submissions.set(submission.id, submission);
    return submission;
  }
}

class FakeChain implements SettlementChainGateway {
  record: OnChainEscrowRecord | null = null;
  latestLedger = 65_010_000;
  latestCloseTime: number | null = null;
  readonly txInfos = new Map<string, TxLookupInfo>();
  eventTxHash: string | null = null;
  sequence = 1000;
  corruptPreparedXdr = false;

  constructor(private readonly nowSeconds: () => number) {}

  async buildPreparedCreateRequestXdr(): Promise<PreparedCreateRequestTx> {
    throw new Error("not used in settlement tests");
  }

  async buildPreparedReleaseRewardXdr(params: {
    contractId: string;
    requester: string;
    chainRequestId: string;
    contributor: string;
  }): Promise<PreparedSettlementTx> {
    this.buildCount();
    return {
      unsignedXdr: buildSettlementXdr({
        action: "PAYOUT",
        source: params.requester,
        contractId: params.contractId,
        chainRequestId: params.chainRequestId,
        contributor: this.corruptPreparedXdr
          ? OTHER_CONTRIBUTOR.publicKey()
          : params.contributor,
        sequence: String(++this.sequence),
      }),
      feeStroops: "1000",
      authEntryCount: 1,
    };
  }

  async buildPreparedRefundExpiredXdr(params: {
    contractId: string;
    requester: string;
    chainRequestId: string;
  }): Promise<PreparedSettlementTx> {
    this.buildCount();
    return {
      unsignedXdr: buildSettlementXdr({
        action: "REFUND",
        source: params.requester,
        contractId: params.contractId,
        chainRequestId: params.chainRequestId,
        sequence: String(++this.sequence),
      }),
      feeStroops: "1000",
      authEntryCount: 1,
    };
  }

  buildCount(): void {
    this.sequence += 0;
  }

  async simulateGetRequest() {
    return { record: this.record, latestLedger: this.latestLedger };
  }

  async getTokenBalanceStroops(): Promise<string | null> {
    return "0";
  }

  async getTransactionInfo(txHash: string): Promise<TxLookupInfo> {
    return (
      this.txInfos.get(txHash.toLowerCase()) ?? {
        found: false,
        source: "rpc",
      }
    );
  }

  async findCreateRequestTxHashByEvent(): Promise<string | null> {
    return null;
  }

  async findSettlementTxHashByEvent(): Promise<string | null> {
    return this.eventTxHash;
  }

  async getLatestLedgerCloseTimeUnixSeconds(): Promise<number | null> {
    return this.latestCloseTime ?? this.nowSeconds();
  }

  confirmSettlement(params: {
    row: StoredRequestRow;
    action: "PAYOUT" | "REFUND";
    contributor?: string | null;
    ledger?: number;
    viaEventOnly?: boolean;
  }): string {
    const xdr = buildSettlementXdr({
      action: params.action,
      source: params.row.requester_wallet,
      chainRequestId: params.row.chain_request_id,
      contributor: params.contributor ?? undefined,
      sequence: String(++this.sequence),
      signWith: REQUESTER,
    });
    const hash = transactionHashFromXdr(xdr);
    this.txInfos.set(hash, {
      found: true,
      source: "rpc",
      success: true,
      ledger: params.ledger ?? 65_010_001,
      closedAtUnixSeconds: this.nowSeconds(),
      envelopeXdr: xdr,
      failureDetail: null,
    });
    this.record = {
      requester: params.row.requester_wallet,
      rewardAmountStroops: BigInt(String(params.row.reward_stroops)),
      expiresAtUnixSeconds: Math.floor(
        Date.parse(params.row.expires_at) / 1000,
      ),
      metadataHashHex: params.row.metadata_hash,
      status: params.action === "PAYOUT" ? "Paid" : "Refunded",
      contributor:
        params.action === "PAYOUT" ? (params.contributor ?? null) : null,
    };
    if (params.viaEventOnly) this.eventTxHash = hash;
    return hash;
  }
}

function makeHarness(overrides?: { nowUnix?: number; contractId?: string }) {
  let nowUnix = overrides?.nowUnix ?? NOW_UNIX;
  const store = new FakeSettlementStore(() => nowUnix * 1000);
  const chain = new FakeChain(() => nowUnix);
  const deps: SettlementServiceDeps = {
    store,
    chain,
    contractId: overrides?.contractId ?? CONTRACT_ID,
    now: () => nowUnix,
  };
  return {
    deps,
    store,
    chain,
    setNow: (value: number) => {
      nowUnix = value;
    },
  };
}

async function seedFundedRow(
  harness: ReturnType<typeof makeHarness>,
  overrides?: { expiresAtUnixSeconds?: number; metadataHash?: string },
): Promise<StoredRequestRow> {
  const expiresAtUnixSeconds =
    overrides?.expiresAtUnixSeconds ?? NOW_UNIX + 3600;
  const fields = {
    chain_request_id: CHAIN_REQUEST_ID,
    title: "Is Sharma General Store open?",
    question: "Is the shop open for walk-in customers right now?",
    category: "shop_open" as const,
    place_name: "Hazratganj, Lucknow",
    location_description: "Near the clock tower",
    latitude: 26.85,
    longitude: 80.94,
    radius_meters: 200,
    evidence_guidance: "Share current hours board text",
    reward_stroops: 100_000_000n,
    expires_at: new Date(expiresAtUnixSeconds * 1000).toISOString(),
  };
  const metadataHash =
    overrides?.metadataHash ?? (await computeRowMetadataHash(fields));
  const row = await harness.store.insertRequest({
    ...fields,
    reward_stroops: 100_000_000,
    metadata_hash: metadataHash,
    status: "OPEN",
    requester_wallet: REQUESTER.publicKey(),
    contract_id: CONTRACT_ID,
    funding_tx_hash: "cd".repeat(32),
    last_synced_at: null,
  });
  harness.chain.record = {
    requester: row.requester_wallet,
    rewardAmountStroops: BigInt(String(row.reward_stroops)),
    expiresAtUnixSeconds,
    metadataHashHex: metadataHash,
    status: "Funded",
    contributor: null,
  };
  return row;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function snapshotOf(row: StoredRequestRow): SettlementRowSnapshot {
  return {
    id: row.id,
    chain_request_id: row.chain_request_id,
    requester_wallet: row.requester_wallet,
    title: row.title,
    reward_stroops: String(row.reward_stroops),
    expires_at: row.expires_at,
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

function syncResult(
  request: StoredRequestRow,
  overrides: Partial<SettlementSyncResult> = {},
): SettlementSyncResult {
  return {
    outcome: "ready_to_sign",
    action: "PAYOUT",
    chainEscrowStatus: "FUNDED",
    request: snapshotOf(request),
    submittedTxHash: null,
    confirmedTxHash: null,
    confirmedLedger: null,
    contributor: null,
    message: "Ready",
    retryable: false,
    ...overrides,
  };
}

describe("settlement envelope verification", () => {
  it("accepts valid release_reward and refund_expired envelopes", () => {
    const payoutXdr = buildSettlementXdr({
      action: "PAYOUT",
      source: REQUESTER.publicKey(),
      contributor: CONTRIBUTOR.publicKey(),
    });
    expect(
      verifyReleaseRewardTxEnvelope(
        payoutXdr,
        {
          sourceAddress: REQUESTER.publicKey(),
          contractId: CONTRACT_ID,
          chainRequestId: CHAIN_REQUEST_ID,
          contributor: CONTRIBUTOR.publicKey(),
        },
        TESTNET_NETWORK_PASSPHRASE,
      ),
    ).toEqual({ ok: true, txHash: transactionHashFromXdr(payoutXdr) });

    const refundXdr = buildSettlementXdr({
      action: "REFUND",
      source: REQUESTER.publicKey(),
    });
    expect(
      verifyRefundExpiredTxEnvelope(
        refundXdr,
        {
          sourceAddress: REQUESTER.publicKey(),
          contractId: CONTRACT_ID,
          chainRequestId: CHAIN_REQUEST_ID,
        },
        TESTNET_NETWORK_PASSPHRASE,
      ),
    ).toEqual({ ok: true, txHash: transactionHashFromXdr(refundXdr) });
  });

  it("rejects mismatched source, contract, contributor, args, and extra operations", () => {
    const base = {
      sourceAddress: REQUESTER.publicKey(),
      contractId: CONTRACT_ID,
      chainRequestId: CHAIN_REQUEST_ID,
      contributor: CONTRIBUTOR.publicKey(),
    };
    expect(
      verifyReleaseRewardTxEnvelope(
        buildSettlementXdr({ action: "PAYOUT", source: REQUESTER.publicKey() }),
        { ...base, sourceAddress: CONTRIBUTOR.publicKey() },
      ).ok,
    ).toBe(false);
    expect(
      verifyReleaseRewardTxEnvelope(
        buildSettlementXdr({
          action: "PAYOUT",
          source: REQUESTER.publicKey(),
          contractId: OTHER_CONTRACT_ID,
        }),
        base,
      ).ok,
    ).toBe(false);
    expect(
      verifyReleaseRewardTxEnvelope(
        buildSettlementXdr({
          action: "PAYOUT",
          source: REQUESTER.publicKey(),
          contributor: OTHER_CONTRIBUTOR.publicKey(),
        }),
        base,
      ).ok,
    ).toBe(false);
    expect(
      verifyReleaseRewardTxEnvelope(
        buildSettlementXdr({
          action: "PAYOUT",
          source: REQUESTER.publicKey(),
          chainRequestId: "ff".repeat(32),
        }),
        base,
      ).ok,
    ).toBe(false);
    expect(
      verifyReleaseRewardTxEnvelope(
        buildSettlementXdr({
          action: "PAYOUT",
          source: REQUESTER.publicKey(),
          extraOp: true,
        }),
        base,
      ).ok,
    ).toBe(false);
    expect(
      verifyRefundExpiredTxEnvelope(
        buildSettlementXdr({ action: "PAYOUT", source: REQUESTER.publicKey() }),
        {
          sourceAddress: REQUESTER.publicKey(),
          contractId: CONTRACT_ID,
          chainRequestId: CHAIN_REQUEST_ID,
        },
      ).ok,
    ).toBe(false);
    const signedXdr = buildSettlementXdr({
      action: "PAYOUT",
      source: REQUESTER.publicKey(),
      signWith: REQUESTER,
    });
    const testnetHash = verifyReleaseRewardTxEnvelope(
      signedXdr,
      base,
      TESTNET_NETWORK_PASSPHRASE,
    );
    const mainnetHash = verifyReleaseRewardTxEnvelope(
      signedXdr,
      base,
      "Public Global Stellar Network ; September 2015",
    );
    expect(testnetHash.ok).toBe(true);
    expect(mainnetHash.ok).toBe(true);
    if (testnetHash.ok && mainnetHash.ok) {
      expect(mainnetHash.txHash).not.toBe(testnetHash.txHash);
    }
  });
});

describe("settlement service", () => {
  it("authorizes only the requester and validates submission/contributor/expiry before preparing payout", async () => {
    const h = makeHarness();
    const row = await seedFundedRow(h);
    const submission = h.store.addSubmission(row.id, CONTRIBUTOR.publicKey());

    await expect(
      prepareSettlement(h.deps, {
        walletAddress: CONTRIBUTOR.publicKey(),
        body: {
          action: "PAYOUT",
          request_id: row.id,
          submission_id: submission.id,
        },
      }),
    ).rejects.toMatchObject({ status: 403, code: "forbidden" });

    await expect(
      prepareSettlement(h.deps, {
        walletAddress: REQUESTER.publicKey(),
        body: { action: "PAYOUT", request_id: row.id },
      }),
    ).rejects.toMatchObject({ status: 400, code: "invalid_submission_id" });

    const selfSubmission = h.store.addSubmission(row.id, REQUESTER.publicKey());
    await expect(
      prepareSettlement(h.deps, {
        walletAddress: REQUESTER.publicKey(),
        body: {
          action: "PAYOUT",
          request_id: row.id,
          submission_id: selfSubmission.id,
        },
      }),
    ).rejects.toMatchObject({ status: 409, code: "wrong_contributor" });

    h.setNow(NOW_UNIX + 3601);
    await expect(
      prepareSettlement(h.deps, {
        walletAddress: REQUESTER.publicKey(),
        body: {
          action: "PAYOUT",
          request_id: row.id,
          submission_id: submission.id,
        },
      }),
    ).rejects.toMatchObject({ status: 409, code: "expired_unpaid" });

    h.setNow(NOW_UNIX);
    const prepared = await prepareSettlement(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: {
        action: "PAYOUT",
        request_id: row.id,
        submission_id: submission.id,
      },
    });
    expect(prepared.mode).toBe("sign_required");
    expect(prepared.contributor).toBe(CONTRIBUTOR.publicKey());
    expect(
      verifyReleaseRewardTxEnvelope(
        prepared.unsigned_xdr ?? "",
        {
          sourceAddress: REQUESTER.publicKey(),
          contractId: CONTRACT_ID,
          chainRequestId: CHAIN_REQUEST_ID,
          contributor: CONTRIBUTOR.publicKey(),
        },
        TESTNET_NETWORK_PASSPHRASE,
      ).ok,
    ).toBe(true);
  });

  it("blocks refund before expiry and prepares refund_expired after expiry", async () => {
    const h = makeHarness();
    const row = await seedFundedRow(h);
    await expect(
      prepareSettlement(h.deps, {
        walletAddress: REQUESTER.publicKey(),
        body: { action: "REFUND", request_id: row.id },
      }),
    ).rejects.toMatchObject({ status: 409, code: "not_expired" });

    h.setNow(NOW_UNIX + 3601);
    const prepared = await prepareSettlement(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { action: "REFUND", request_id: row.id },
    });
    expect(prepared.mode).toBe("sign_required");
    expect(
      verifyRefundExpiredTxEnvelope(
        prepared.unsigned_xdr ?? "",
        {
          sourceAddress: REQUESTER.publicKey(),
          contractId: CONTRACT_ID,
          chainRequestId: CHAIN_REQUEST_ID,
        },
        TESTNET_NETWORK_PASSPHRASE,
      ).ok,
    ).toBe(true);
  });

  it("confirms payout, persists exact hash and contributor, and prevents duplicate payout", async () => {
    const h = makeHarness();
    const row = await seedFundedRow(h);
    const chosen = h.store.addSubmission(row.id, CONTRIBUTOR.publicKey());
    const rejected = h.store.addSubmission(
      row.id,
      OTHER_CONTRIBUTOR.publicKey(),
    );
    const hash = h.chain.confirmSettlement({
      row,
      action: "PAYOUT",
      contributor: CONTRIBUTOR.publicKey(),
    });
    await h.store.upsertFundTransaction({
      request_id: row.id,
      operation: "PAYOUT",
      tx_hash: hash,
      status: "SUBMITTED",
    });

    const result = await syncSettlement(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { action: "PAYOUT", request_id: row.id, tx_hash: hash },
    });
    expect(result.outcome).toBe("confirmed");
    expect(result.chainEscrowStatus).toBe("PAID");
    expect(result.confirmedTxHash).toBe(hash);
    expect(result.contributor).toBe(CONTRIBUTOR.publicKey());
    expect(result.request.status).toBe("PAID");
    expect(result.request.payout_tx_hash).toBe(hash);
    expect(result.request.selected_submission_id).toBe(chosen.id);
    expect(h.store.submissions.get(chosen.id)?.status).toBe("PAID");
    expect(h.store.submissions.get(rejected.id)?.status).toBe("NOT_SELECTED");

    const secondPrepare = await prepareSettlement(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: {
        action: "PAYOUT",
        request_id: row.id,
        submission_id: chosen.id,
      },
    });
    expect(secondPrepare.mode).toBe("already_settled");
    expect(secondPrepare.unsigned_xdr).toBeNull();

    await expect(
      prepareSettlement(h.deps, {
        walletAddress: REQUESTER.publicKey(),
        body: {
          action: "PAYOUT",
          request_id: row.id,
          submission_id: rejected.id,
        },
      }),
    ).rejects.toMatchObject({ status: 409, code: "reconciliation_required" });

    const refundAttempt = await syncSettlement(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { action: "REFUND", request_id: row.id },
    });
    expect(refundAttempt.outcome).toBe("reconciliation_required");
    expect(refundAttempt.chainEscrowStatus).toBe("PAID");
    expect(h.chain.txInfos.size).toBe(1);
  });

  it("discovers the settlement hash by contract event and confirms refund exclusively", async () => {
    const h = makeHarness();
    const row = await seedFundedRow(h);
    h.setNow(NOW_UNIX + 3601);
    const hash = h.chain.confirmSettlement({
      row,
      action: "REFUND",
      viaEventOnly: true,
    });

    const result = await syncSettlement(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { action: "REFUND", request_id: row.id },
    });
    expect(result.outcome).toBe("confirmed");
    expect(result.chainEscrowStatus).toBe("REFUNDED");
    expect(result.confirmedTxHash).toBe(hash);
    expect(result.request.status).toBe("REFUNDED");
    expect(result.request.refund_tx_hash).toBe(hash);

    const payoutAttempt = await prepareSettlement(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: {
        action: "PAYOUT",
        request_id: row.id,
        submission_id: h.store.addSubmission(row.id, CONTRIBUTOR.publicKey())
          .id,
      },
    }).catch((err: unknown) => err);
    expect(payoutAttempt).toBeInstanceOf(SettlementError);
    expect(payoutAttempt).toMatchObject({ code: "reconciliation_required" });
  });

  it("tracks in-flight, failed, and cancelled attempts without double signing", async () => {
    const h = makeHarness();
    const row = await seedFundedRow(h);
    const submission = h.store.addSubmission(row.id, CONTRIBUTOR.publicKey());
    const pendingXdr = buildSettlementXdr({
      action: "PAYOUT",
      source: REQUESTER.publicKey(),
      contributor: CONTRIBUTOR.publicKey(),
      signWith: REQUESTER,
    });
    const pendingHash = transactionHashFromXdr(pendingXdr);
    await h.store.upsertFundTransaction({
      request_id: row.id,
      operation: "PAYOUT",
      tx_hash: pendingHash,
      status: "SUBMITTED",
    });

    const pending = await prepareSettlement(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: {
        action: "PAYOUT",
        request_id: row.id,
        submission_id: submission.id,
      },
    }).catch((err: unknown) => err);
    expect(pending).toMatchObject({
      status: 409,
      code: "settlement_in_progress",
    });

    const cancelled = await syncSettlement(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: {
        action: "PAYOUT",
        request_id: row.id,
        submission_id: submission.id,
        cancelled: true,
      },
    });
    expect(cancelled.outcome).toBe("pending");

    h.setNow(NOW_UNIX + 400);
    const failed = await syncSettlement(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: {
        action: "PAYOUT",
        request_id: row.id,
        tx_hash: pendingHash,
        submission_error: "RPC rejected",
      },
    });
    expect(failed.outcome).toBe("failed");
    expect(failed.retryable).toBe(true);
    expect(failed.request.status).toBe("PAYOUT_FAILED");
  });

  it("blocks settlement when metadata hash or chain parameters diverge", async () => {
    const h = makeHarness();
    const row = await seedFundedRow(h, { metadataHash: "11".repeat(32) });
    const result = await syncSettlement(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { action: "PAYOUT", request_id: row.id },
    });
    expect(result.outcome).toBe("reconciliation_required");
    expect(result.chainEscrowStatus).toBe("MISMATCH");
  });
});

describe("settlement client flow", () => {
  it("prepares, verifies, signs, broadcasts, and confirms without a second signature", async () => {
    const h = makeHarness();
    const row = await seedFundedRow(h);
    const submission = h.store.addSubmission(row.id, CONTRIBUTOR.publicKey());
    const signedXdr = buildSettlementXdr({
      action: "PAYOUT",
      source: REQUESTER.publicKey(),
      contributor: CONTRIBUTOR.publicKey(),
      signWith: REQUESTER,
    });
    const hash = transactionHashFromXdr(signedXdr);

    const prepareResult = await prepareSettlement(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: {
        action: "PAYOUT",
        request_id: row.id,
        submission_id: submission.id,
      },
    });
    expect(prepareResult.unsigned_xdr).toBeTruthy();
    const confirmedRow: StoredRequestRow = {
      ...row,
      status: "PAID",
      payout_tx_hash: hash,
      selected_submission_id: submission.id,
    };
    h.chain.confirmSettlement({
      row,
      action: "PAYOUT",
      contributor: CONTRIBUTOR.publicKey(),
    });
    const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
    const fetchFn = vi.fn(
      async (url: RequestInfo | URL, init?: RequestInit) => {
        const path = String(url);
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        calls.push({ path, body });
        if (path.includes("/prepare")) return jsonResponse(prepareResult);
        return jsonResponse(
          syncResult(confirmedRow, {
            outcome: "confirmed",
            chainEscrowStatus: "PAID",
            confirmedTxHash: hash,
            confirmedLedger: 65_010_001,
            contributor: CONTRIBUTOR.publicKey(),
            submittedTxHash: hash,
          }),
        );
      },
    ) as unknown as typeof fetch;
    const signTransaction = vi.fn(async () => ({
      signedTxXdr: signedXdr,
      signerAddress: REQUESTER.publicKey(),
    }));
    const deps: SettlementClientDeps = {
      signTransaction,
      fetchFn,
      broadcastTransaction: async () => ({ status: "PENDING", hash }),
    };

    const result = await runSettlementFlow(
      {
        token: "my.jwt.token",
        sessionWallet: REQUESTER.publicKey(),
        action: "PAYOUT",
        requestId: row.id,
        submissionId: submission.id,
      },
      deps,
    );
    expect(result.outcome).toBe("confirmed");
    expect(result.confirmedTxHash).toBe(hash);
    expect(signTransaction).toHaveBeenCalledTimes(1);
    expect(calls.at(-1)?.body.tx_hash).toBe(hash);
    expect(calls.at(-1)?.body.action).toBe("PAYOUT");
  });

  it("refuses to sign a tampered XDR and handles already_settled without signing", async () => {
    const h = makeHarness();
    const row = await seedFundedRow(h);
    const submission = h.store.addSubmission(row.id, CONTRIBUTOR.publicKey());
    const prepareResult = await prepareSettlement(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: {
        action: "PAYOUT",
        request_id: row.id,
        submission_id: submission.id,
      },
    });
    const fetchFn = vi.fn(async (url: RequestInfo | URL) =>
      String(url).includes("/prepare")
        ? jsonResponse({
            ...prepareResult,
            unsigned_xdr: buildSettlementXdr({
              action: "PAYOUT",
              source: REQUESTER.publicKey(),
              contributor: OTHER_CONTRIBUTOR.publicKey(),
            }),
          })
        : jsonResponse(syncResult(row, { outcome: "cancelled" })),
    ) as unknown as typeof fetch;
    const signTransaction = vi.fn();
    await expect(
      runSettlementFlow(
        {
          token: "my.jwt.token",
          sessionWallet: REQUESTER.publicKey(),
          action: "PAYOUT",
          requestId: row.id,
          submissionId: submission.id,
        },
        { signTransaction, fetchFn },
      ),
    ).rejects.toMatchObject({
      code: "prepare_failed",
      message: expect.stringContaining(
        "Refusing to sign unexpected transaction",
      ),
    });
    expect(signTransaction).not.toHaveBeenCalled();

    const settledFetch = vi.fn(async () =>
      jsonResponse({
        mode: "already_settled",
        action: "PAYOUT",
        request: snapshotOf({
          ...row,
          status: "PAID",
          payout_tx_hash: "ee".repeat(32),
        }),
        unsigned_xdr: null,
        network_passphrase: TESTNET_NETWORK_PASSPHRASE,
        contract_id: CONTRACT_ID,
        contributor: CONTRIBUTOR.publicKey(),
        estimated_fee_stroops: null,
        message: "Already settled",
      }),
    ) as unknown as typeof fetch;
    const already = await runSettlementFlow(
      {
        token: "my.jwt.token",
        sessionWallet: REQUESTER.publicKey(),
        action: "PAYOUT",
        requestId: row.id,
        submissionId: submission.id,
      },
      { signTransaction, fetchFn: settledFetch },
    );
    expect(already.outcome).toBe("confirmed");
    expect(already.confirmedTxHash).toBe("ee".repeat(32));
    expect(signTransaction).not.toHaveBeenCalled();
  });

  it("sends cancelled status when wallet signing is rejected and supports standalone sync", async () => {
    const h = makeHarness();
    const row = await seedFundedRow(h);
    const submission = h.store.addSubmission(row.id, CONTRIBUTOR.publicKey());
    const prepareResult = await prepareSettlement(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: {
        action: "PAYOUT",
        request_id: row.id,
        submission_id: submission.id,
      },
    });
    const bodies: Array<Record<string, unknown>> = [];
    const fetchFn = vi.fn(
      async (url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        bodies.push(body);
        if (String(url).includes("/prepare"))
          return jsonResponse(prepareResult);
        return jsonResponse(syncResult(row, { outcome: "cancelled" }));
      },
    ) as unknown as typeof fetch;
    const result = await runSettlementFlow(
      {
        token: "my.jwt.token",
        sessionWallet: REQUESTER.publicKey(),
        action: "PAYOUT",
        requestId: row.id,
        submissionId: submission.id,
      },
      {
        fetchFn,
        signTransaction: async () => {
          throw new Error("User rejected the request");
        },
      },
    );
    expect(result.outcome).toBe("cancelled");
    expect(bodies.at(-1)?.cancelled).toBe(true);

    const synced = await syncSettlementStatus(
      {
        token: "my.jwt.token",
        action: "REFUND",
        requestId: row.id,
      },
      { fetchFn },
    );
    expect(synced.outcome).toBe("cancelled");
    expect(bodies.at(-1)?.action).toBe("REFUND");
  });

  it("maps settlement errors into structured responses", () => {
    const response = settlementErrorResponse(
      new SettlementError(409, "wrong_contributor", "Invalid recipient", {
        requestId: "abc",
      }),
    );
    expect(response.status).toBe(409);
    return response.json().then((body) => {
      expect(body).toEqual({
        error: {
          code: "wrong_contributor",
          message: "Invalid recipient",
          request_id: "abc",
        },
      });
    });
  });
});
