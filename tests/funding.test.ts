import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Account,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { computeMetadataHash } from "../lib/metadata";
import {
  FundingError,
  NATIVE_XLM_SAC_TESTNET,
  TX_NOT_FOUND_GRACE_SECONDS,
  computeRowMetadataHash,
  contractExplorerUrl,
  isRequestUuid,
  txExplorerUrl,
  validateFundingDraft,
  type FundingDraftInput,
  type FundingPrepareResult,
  type FundingSyncResult,
  type MetadataSourceFields,
} from "../lib/funding/shared";
import type {
  EscrowFundingStore,
  NewStoredRequestValues,
  StoredChainTransaction,
  StoredRequestPatch,
  StoredRequestRow,
  UpsertFundTransactionInput,
} from "../lib/funding/store-types";
import type {
  BuildPreparedCreateRequestParams,
  EscrowChainGateway,
  PreparedCreateRequestTx,
  TxLookupInfo,
} from "../lib/funding/chain-gateway";
import {
  parseEscrowRequestNative,
  parseEscrowStatus,
  transactionHashFromXdr,
  verifyCreateRequestTxEnvelope,
  type OnChainEscrowRecord,
} from "../lib/funding/tx";
import {
  prepareEscrowFunding,
  syncEscrowFunding,
  type EscrowFundingServiceDeps,
} from "../lib/funding/server/service";
import {
  fundingErrorResponse,
  readAuthenticatedFundingRequest,
} from "../lib/funding/server/http";
import { runFundingFlow, syncRequestFunding } from "../lib/funding/client";
import { createSupabaseEscrowFundingStore } from "../lib/funding/server/store";
import {
  createSorobanEscrowGateway,
  envelopeXdrToBase64String,
} from "../lib/funding/server/chain";
import { WalletError } from "../lib/wallet/errors";
import { signWalletSession } from "../lib/wallet/server/session";
import { TESTNET_NETWORK_PASSPHRASE } from "../lib/wallet/constants";

const CONTRACT_ID = "CDP5TLT7KDQX74OM2KFPR2DLCP3QK2ASPK6O4P4GZISPGTAOM27YYFF5";
const OTHER_CONTRACT_ID =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const REQUESTER = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7));
const OTHER_WALLET = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 8));
const NOW_UNIX = 1_800_000_000;

function buildCreateRequestXdr(opts: {
  source: string;
  contractId?: string;
  chainRequestId: string;
  rewardStroops: bigint;
  expiresAtUnixSeconds: number;
  metadataHashHex: string;
  sequence?: string;
  functionName?: string;
  extraOp?: boolean;
  signWith?: Keypair;
}): string {
  const builder = new TransactionBuilder(
    new Account(opts.source, opts.sequence ?? "1000"),
    { fee: "1000", networkPassphrase: TESTNET_NETWORK_PASSPHRASE },
  ).addOperation(
    Operation.invokeContractFunction({
      contract: opts.contractId ?? CONTRACT_ID,
      function: opts.functionName ?? "create_request",
      args: [
        nativeToScVal(opts.source, { type: "address" }),
        nativeToScVal(Buffer.from(opts.chainRequestId, "hex"), {
          type: "bytes",
        }),
        nativeToScVal(opts.rewardStroops, { type: "i128" }),
        nativeToScVal(BigInt(opts.expiresAtUnixSeconds), { type: "u64" }),
        nativeToScVal(Buffer.from(opts.metadataHashHex, "hex"), {
          type: "bytes",
        }),
      ],
    }),
  );
  if (opts.extraOp) {
    builder.addOperation(Operation.bumpSequence({ bumpTo: "9000000" }));
  }
  const tx = builder.setTimeout(180).build();
  if (opts.signWith) tx.sign(opts.signWith);
  return tx.toXDR();
}

function sampleDraft(
  overrides: Partial<FundingDraftInput> = {},
): FundingDraftInput {
  return {
    title: "Is Sharma General Store open?",
    question: "Is the shop open for walk-in customers right now?",
    category: "shop_open",
    place_name: "Hazratganj, Lucknow",
    location_description: "Near the clock tower",
    latitude: 26.85,
    longitude: 80.94,
    radius_meters: 200,
    reward_stroops: "100000000",
    expires_at: new Date((NOW_UNIX + 3600) * 1000).toISOString(),
    evidence_guidance: "Share current hours board text",
    ...overrides,
  };
}

class FakeStore implements EscrowFundingStore {
  readonly rows = new Map<string, StoredRequestRow>();
  readonly txs: StoredChainTransaction[] = [];
  insertCount = 0;

  constructor(private readonly clockMs: () => number) {}

  private iso(): string {
    return new Date(this.clockMs()).toISOString();
  }

  async findRequestById(id: string): Promise<StoredRequestRow | null> {
    return this.rows.get(id) ?? null;
  }

  async insertRequest(
    values: NewStoredRequestValues,
  ): Promise<StoredRequestRow> {
    this.insertCount += 1;
    const nowIso = this.iso();
    const row: StoredRequestRow = {
      ...values,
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

  async upsertFundTransaction(
    values: UpsertFundTransactionInput,
  ): Promise<StoredChainTransaction> {
    const hash = values.tx_hash.toLowerCase();
    const existing = this.txs.find(
      (tx) => tx.request_id === values.request_id && tx.tx_hash === hash,
    );
    const ranks: Record<string, number> = {
      SUBMITTED: 0,
      UNKNOWN: 1,
      FAILED: 2,
      CONFIRMED: 3,
    };
    const nowIso = this.iso();
    if (existing) {
      if (
        ranks[values.status] >= ranks[existing.status] ||
        values.status === existing.status
      ) {
        existing.status = values.status;
        existing.ledger = values.ledger ?? null;
        existing.error_message = values.error_message ?? null;
      }
      return { ...existing };
    }
    const row: StoredChainTransaction = {
      id: randomUUID(),
      request_id: values.request_id,
      operation: "FUND",
      tx_hash: hash,
      status: values.status,
      ledger: values.ledger ?? null,
      error_message: values.error_message ?? null,
      created_at: nowIso,
    };
    this.txs.push(row);
    return { ...row };
  }
}

class FakeChain implements EscrowChainGateway {
  record: OnChainEscrowRecord | null = null;
  latestLedger = 65_010_000;
  latestCloseTime: number | null = null;
  readonly txInfos = new Map<string, TxLookupInfo>();
  eventTxHash: string | null = null;
  contractBalance = "0";
  buildCount = 0;
  sequenceCounter = 1000;
  corruptBuildReward = false;

  constructor(private readonly nowSeconds: () => number) {}

  async buildPreparedCreateRequestXdr(
    params: BuildPreparedCreateRequestParams,
  ): Promise<PreparedCreateRequestTx> {
    this.buildCount += 1;
    this.sequenceCounter += 1;
    return {
      unsignedXdr: buildCreateRequestXdr({
        source: params.requester,
        contractId: params.contractId,
        chainRequestId: params.chainRequestId,
        rewardStroops: this.corruptBuildReward
          ? params.rewardStroops + 1n
          : params.rewardStroops,
        expiresAtUnixSeconds: params.expiresAtUnixSeconds,
        metadataHashHex: params.metadataHashHex,
        sequence: String(this.sequenceCounter),
      }),
      feeStroops: "1000",
      authEntryCount: 1,
    };
  }

  async simulateGetRequest() {
    return { record: this.record, latestLedger: this.latestLedger };
  }

  async getTokenBalanceStroops() {
    return this.contractBalance;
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
    return this.eventTxHash;
  }

  async getLatestLedgerCloseTimeUnixSeconds(): Promise<number | null> {
    return this.latestCloseTime ?? this.nowSeconds();
  }

  simulateConfirmedCreateTx(
    row: StoredRequestRow,
    txXdr: string,
    ledger = 65_010_001,
  ): string {
    const hash = transactionHashFromXdr(txXdr);
    this.txInfos.set(hash, {
      found: true,
      source: "rpc",
      success: true,
      ledger,
      closedAtUnixSeconds: this.nowSeconds(),
      envelopeXdr: txXdr,
      failureDetail: null,
    });
    this.record = {
      requester: row.requester_wallet,
      rewardAmountStroops: BigInt(String(row.reward_stroops)),
      expiresAtUnixSeconds: Math.floor(Date.parse(row.expires_at) / 1000),
      metadataHashHex: row.metadata_hash,
      status: "Funded",
      contributor: null,
    };
    this.contractBalance = String(row.reward_stroops);
    this.eventTxHash = hash;
    return hash;
  }
}

function makeService(overrides?: { nowUnix?: number; contractId?: string }) {
  let nowUnix = overrides?.nowUnix ?? NOW_UNIX;
  const store = new FakeStore(() => nowUnix * 1000);
  const chain = new FakeChain(() => nowUnix);
  const deps: EscrowFundingServiceDeps = {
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

async function seedDraftRow(
  harness: ReturnType<typeof makeService>,
  walletAddress: string = REQUESTER.publicKey(),
): Promise<StoredRequestRow> {
  const validated = validateFundingDraft(sampleDraft(), NOW_UNIX);
  if (!validated.ok) throw new Error(validated.message);
  const d = validated.value;
  const chainRequestId = "ab".repeat(32);
  const expires_at = d.expires_at;
  const metadata_hash = await computeRowMetadataHash({
    chain_request_id: chainRequestId,
    title: d.title,
    question: d.question,
    category: d.category,
    place_name: d.place_name,
    location_description: d.location_description,
    latitude: d.latitude,
    longitude: d.longitude,
    radius_meters: d.radius_meters,
    evidence_guidance: d.evidence_guidance,
    reward_stroops: d.rewardStroopsBigInt,
    expires_at,
  });
  return harness.store.insertRequest({
    chain_request_id: chainRequestId,
    requester_wallet: walletAddress,
    title: d.title,
    question: d.question,
    category: d.category,
    place_name: d.place_name,
    location_description: d.location_description,
    latitude: d.latitude,
    longitude: d.longitude,
    radius_meters: d.radius_meters,
    evidence_guidance: d.evidence_guidance,
    reward_stroops: Number(d.rewardStroopsBigInt),
    expires_at,
    metadata_hash,
    status: "DRAFT",
    contract_id: CONTRACT_ID,
    funding_tx_hash: null,
    last_synced_at: null,
  });
}

function expectationForRow(row: StoredRequestRow) {
  return {
    sourceAddress: row.requester_wallet,
    contractId: CONTRACT_ID,
    chainRequestId: row.chain_request_id,
    rewardStroops: BigInt(String(row.reward_stroops)),
    expiresAtUnixSeconds: Math.floor(Date.parse(row.expires_at) / 1000),
    metadataHashHex: row.metadata_hash,
  };
}

function makeXdrMapScVal(opts: {
  requester: string;
  reward: bigint;
  expires: bigint;
  metadataHex: string;
  status: string;
  contributor?: string | null;
}): xdr.ScVal {
  const entry = (key: string, val: xdr.ScVal) =>
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val });
  return xdr.ScVal.scvMap([
    entry("requester", nativeToScVal(opts.requester, { type: "address" })),
    entry("reward_amount", nativeToScVal(opts.reward, { type: "i128" })),
    entry("expires_at", nativeToScVal(opts.expires, { type: "u64" })),
    entry(
      "metadata_hash",
      nativeToScVal(Buffer.from(opts.metadataHex, "hex"), { type: "bytes" }),
    ),
    entry("status", xdr.ScVal.scvSymbol(opts.status)),
    entry(
      "contributor",
      opts.contributor
        ? nativeToScVal(opts.contributor, { type: "address" })
        : xdr.ScVal.scvVoid(),
    ),
  ]);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeSyncResult(
  request: FundingRowSnapshotLike,
  overrides: Partial<FundingSyncResult> = {},
): FundingSyncResult {
  return {
    outcome: "pending",
    chainEscrowStatus: "NOT_CREATED",
    request,
    submittedTxHash: null,
    confirmedTxHash: null,
    confirmedLedger: null,
    contractTokenBalanceStroops: null,
    message: "pending",
    retryable: true,
    ...overrides,
  };
}

type FundingRowSnapshotLike = FundingSyncResult["request"];

async function signedEnvelopeForRow(row: StoredRequestRow): Promise<string> {
  const xdrStr = buildCreateRequestXdr({
    source: row.requester_wallet,
    chainRequestId: row.chain_request_id,
    rewardStroops: BigInt(String(row.reward_stroops)),
    expiresAtUnixSeconds: Math.floor(Date.parse(row.expires_at) / 1000),
    metadataHashHex: row.metadata_hash,
    signWith: REQUESTER,
  });
  return xdrStr;
}

describe("canonical metadata hash vectors", () => {
  const baseMinimal: MetadataSourceFields = {
    chain_request_id: "aa".repeat(32),
    title: "Shop open?",
    question: "Is the store open now?",
    category: "shop_open",
    place_name: "Hazratganj",
    location_description: null,
    latitude: null,
    longitude: null,
    radius_meters: null,
    evidence_guidance: null,
    reward_stroops: 100_000_000,
    expires_at: new Date(1_800_000_000 * 1000).toISOString(),
  };

  it("matches the independent minimal Python SHA-256 vector", async () => {
    const viaCanonical = await computeMetadataHash({
      schema_version: 1,
      chain_request_id: "aa".repeat(32),
      title: "Shop open?",
      question: "Is the store open now?",
      category: "shop_open",
      place_name: "Hazratganj",
      visibility: "public",
      reward_stroops: 100_000_000,
      expires_at: 1_800_000_000,
    });
    const viaRow = await computeRowMetadataHash(baseMinimal);
    expect(viaCanonical).toBe(
      "1b0b1acfca2537013fcbf24b6a06c5775d0c2d0c8b52f27a06948d36f809dd05",
    );
    expect(viaRow).toBe(viaCanonical);
  });

  it("matches the all-optionals NFC vector and normalizes NFD input identically", async () => {
    const canonicalInput: MetadataSourceFields = {
      chain_request_id: "0123456789abcdef".repeat(4),
      title: "Café open?".normalize("NFC"),
      question: "Is chai available? ₹10",
      category: "item_availability",
      place_name: "Hazratganj, Lucknow",
      location_description: "Near gate 2",
      latitude: -33.8688,
      longitude: 151.2093,
      radius_meters: 250,
      evidence_guidance: "Show shelf photo",
      reward_stroops: 123_456_789,
      expires_at: new Date(1_800_086_400 * 1000).toISOString(),
    };
    const nfdInput: MetadataSourceFields = {
      ...canonicalInput,
      title: "Cafe\u0301 open?",
    };
    const expected =
      "3a2ef118e722ef8ef8d61058d3f9821cec28051f729c7f0a665573c7d7654a26";
    expect(await computeRowMetadataHash(canonicalInput)).toBe(expected);
    expect(await computeRowMetadataHash(nfdInput)).toBe(expected);
  });

  it("changes hash when reward, expiry, or optional presence changes", async () => {
    const baseHash = await computeRowMetadataHash(baseMinimal);
    expect(
      await computeRowMetadataHash({
        ...baseMinimal,
        reward_stroops: 100_000_001,
      }),
    ).not.toBe(baseHash);
    expect(
      await computeRowMetadataHash({
        ...baseMinimal,
        location_description: "",
      }),
    ).not.toBe(baseHash);
  });
});

describe("validators, UUID guard, and explorer links", () => {
  it("isRequestUuid never throws on non-strings and rejects non-UUIDs", () => {
    expect(() => isRequestUuid(null)).not.toThrow();
    expect(isRequestUuid(null)).toBe(false);
    expect(isRequestUuid(undefined)).toBe(false);
    expect(isRequestUuid(123 as unknown as string)).toBe(false);
    expect(isRequestUuid({} as unknown as string)).toBe(false);
    expect(isRequestUuid("demo-hazratganj-shop")).toBe(false);
    expect(isRequestUuid(randomUUID())).toBe(true);
  });

  it("builds Stellar Expert Testnet URLs only for valid C addresses and 64-hex hashes", () => {
    expect(contractExplorerUrl(CONTRACT_ID)).toBe(
      `https://stellar.expert/explorer/testnet/contract/${CONTRACT_ID}`,
    );
    expect(contractExplorerUrl("bad")).toBeNull();
    expect(contractExplorerUrl(null)).toBeNull();
    const hash = "a".repeat(64);
    expect(txExplorerUrl(hash)).toBe(
      `https://stellar.expert/explorer/testnet/tx/${hash}`,
    );
    expect(txExplorerUrl("abc")).toBeNull();
    expect(NATIVE_XLM_SAC_TESTNET).toHaveLength(56);
  });

  it("validateFundingDraft enforces reward, expiry window, and coordinate pair rules", () => {
    expect(validateFundingDraft(sampleDraft(), NOW_UNIX).ok).toBe(true);
    expect(
      validateFundingDraft(
        sampleDraft({
          expires_at: new Date((NOW_UNIX - 10) * 1000).toISOString(),
        }),
        NOW_UNIX,
      ).ok,
    ).toBe(false);
    expect(
      validateFundingDraft(
        sampleDraft({
          expires_at: new Date(
            (NOW_UNIX + 2_592_000 + 60) * 1000,
          ).toISOString(),
        }),
        NOW_UNIX,
      ).ok,
    ).toBe(false);
    expect(
      validateFundingDraft(sampleDraft({ reward_stroops: "0" }), NOW_UNIX).ok,
    ).toBe(false);
    expect(
      validateFundingDraft(
        sampleDraft({ reward_stroops: "10000000000001" }),
        NOW_UNIX,
      ).ok,
    ).toBe(false);
    expect(
      validateFundingDraft(sampleDraft({ longitude: null }), NOW_UNIX).ok,
    ).toBe(false);
    const ok = validateFundingDraft(sampleDraft(), NOW_UNIX);
    if (ok.ok) {
      expect(ok.value.reward_stroops).toBe("100000000");
      expect(ok.value.rewardStroopsBigInt).toBe(100_000_000n);
    }
  });
});

describe("tx envelope verification and get_request native parsing", () => {
  const rowFields = {
    chainRequestId: "12".repeat(32),
    rewardStroops: 250_000_000n,
    expiresAtUnixSeconds: NOW_UNIX + 600,
    metadataHashHex: "34".repeat(32),
  };

  it("verifies exact create_request envelope and hash is independent of signatures", () => {
    const unsignedXdr = buildCreateRequestXdr({
      source: REQUESTER.publicKey(),
      ...rowFields,
    });
    const tx = TransactionBuilder.fromXDR(
      unsignedXdr,
      TESTNET_NETWORK_PASSPHRASE,
    );
    tx.sign(REQUESTER);
    const signedXdr = tx.toXDR();

    const checkUnsigned = verifyCreateRequestTxEnvelope(unsignedXdr, {
      sourceAddress: REQUESTER.publicKey(),
      contractId: CONTRACT_ID,
      ...rowFields,
    });
    expect(checkUnsigned.ok).toBe(true);

    const checkSigned = verifyCreateRequestTxEnvelope(signedXdr, {
      sourceAddress: REQUESTER.publicKey(),
      contractId: CONTRACT_ID,
      ...rowFields,
    });
    expect(checkSigned).toEqual(checkUnsigned);
    expect(transactionHashFromXdr(signedXdr)).toBe(
      transactionHashFromXdr(unsignedXdr),
    );
  });

  it("rejects envelopes with wrong source, args, target, op count, or malformed XDR", () => {
    const expected = {
      sourceAddress: REQUESTER.publicKey(),
      contractId: CONTRACT_ID,
      ...rowFields,
    };
    const cases = [
      buildCreateRequestXdr({
        source: OTHER_WALLET.publicKey(),
        ...rowFields,
      }),
      buildCreateRequestXdr({
        source: REQUESTER.publicKey(),
        ...rowFields,
        rewardStroops: rowFields.rewardStroops + 1n,
      }),
      buildCreateRequestXdr({
        source: REQUESTER.publicKey(),
        ...rowFields,
        expiresAtUnixSeconds: rowFields.expiresAtUnixSeconds + 1,
      }),
      buildCreateRequestXdr({
        source: REQUESTER.publicKey(),
        ...rowFields,
        metadataHashHex: "56".repeat(32),
      }),
      buildCreateRequestXdr({
        source: REQUESTER.publicKey(),
        ...rowFields,
        chainRequestId: "78".repeat(32),
      }),
      buildCreateRequestXdr({
        source: REQUESTER.publicKey(),
        ...rowFields,
        contractId: OTHER_CONTRACT_ID,
      }),
      buildCreateRequestXdr({
        source: REQUESTER.publicKey(),
        ...rowFields,
        functionName: "refund_expired",
      }),
      buildCreateRequestXdr({
        source: REQUESTER.publicKey(),
        ...rowFields,
        extraOp: true,
      }),
    ];
    for (const xdrStr of cases) {
      expect(verifyCreateRequestTxEnvelope(xdrStr, expected).ok).toBe(false);
    }
    expect(verifyCreateRequestTxEnvelope("not-base64-xdr!!", expected).ok).toBe(
      false,
    );
  });

  it("parses real scValToNative map output and contractdata shapes", () => {
    const mapVal = makeXdrMapScVal({
      requester: REQUESTER.publicKey(),
      reward: 100_000_000n,
      expires: BigInt(NOW_UNIX + 3600),
      metadataHex: "9a".repeat(32),
      status: "Funded",
    });
    const native = scValToNative(mapVal);
    const parsed = parseEscrowRequestNative(native);
    expect(parsed).toEqual({
      requester: REQUESTER.publicKey(),
      rewardAmountStroops: 100_000_000n,
      expiresAtUnixSeconds: NOW_UNIX + 3600,
      metadataHashHex: "9a".repeat(32),
      status: "Funded",
      contributor: null,
    });
    expect(parseEscrowRequestNative(native && [native])).toEqual(parsed);
    expect(parseEscrowRequestNative(null)).toBeNull();
    expect(parseEscrowRequestNative(undefined)).toBeNull();
  });

  it("handles enum variants for status and rejects malformed records", () => {
    expect(parseEscrowStatus("funded")).toBe("Funded");
    expect(parseEscrowStatus(["Paid"])).toBe("Paid");
    expect(parseEscrowStatus({ tag: "Refunded" })).toBe("Refunded");
    expect(parseEscrowStatus({ Funded: {} })).toBe("Funded");
    expect(parseEscrowStatus("Unknown")).toBeNull();

    expect(() =>
      parseEscrowRequestNative({
        requester: "not-a-stellar-address",
        reward_amount: 1n,
        expires_at: 1n,
        metadata_hash: "9a".repeat(32),
        status: "Funded",
      }),
    ).toThrow();
    expect(() =>
      parseEscrowRequestNative({
        requester: REQUESTER.publicKey(),
        reward_amount: 0n,
        expires_at: 1n,
        metadata_hash: "9a".repeat(32),
        status: "Funded",
      }),
    ).toThrow();
    expect(() =>
      parseEscrowRequestNative({
        requester: REQUESTER.publicKey(),
        reward_amount: 1n,
        expires_at: 1n,
        metadata_hash: new Uint8Array(31),
        status: "Funded",
      }),
    ).toThrow();
  });
});

describe("server prepareEscrowFunding and syncEscrowFunding", () => {
  it("prepare with draft inserts one DRAFT row then moves to FUNDING_PENDING with verified unsigned XDR", async () => {
    const h = makeService();
    const prep = await prepareEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { draft: sampleDraft() },
    });
    expect(prep.mode).toBe("sign_required");
    expect(prep.request.status).toBe("FUNDING_PENDING");
    expect(prep.request.funding_tx_hash).toBeNull();
    expect(prep.request.contract_id).toBe(CONTRACT_ID);
    expect(prep.network_passphrase).toBe(TESTNET_NETWORK_PASSPHRASE);
    expect(h.store.insertCount).toBe(1);

    const stored = h.store.rows.get(prep.request.id)!;
    const check = verifyCreateRequestTxEnvelope(
      prep.unsigned_xdr!,
      expectationForRow(stored),
    );
    expect(check.ok).toBe(true);
    expect(stored.metadata_hash).toBe(prep.request.metadata_hash);
  });

  it("rejects unauthenticated/wrong-wallet access and invalid IDs without touching rows", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    await expect(
      prepareEscrowFunding(h.deps, {
        walletAddress: OTHER_WALLET.publicKey(),
        body: { request_id: row.id },
      }),
    ).rejects.toMatchObject({ status: 403, code: "forbidden" });
    await expect(
      syncEscrowFunding(h.deps, {
        walletAddress: OTHER_WALLET.publicKey(),
        body: { request_id: row.id },
      }),
    ).rejects.toMatchObject({ status: 403, code: "forbidden" });
    await expect(
      syncEscrowFunding(h.deps, {
        walletAddress: REQUESTER.publicKey(),
        body: { request_id: randomUUID() },
      }),
    ).rejects.toMatchObject({ status: 404, code: "not_found" });
    await expect(
      syncEscrowFunding(h.deps, {
        walletAddress: REQUESTER.publicKey(),
        body: { request_id: 123 },
      }),
    ).rejects.toMatchObject({ status: 400, code: "invalid_request_id" });
    await expect(
      prepareEscrowFunding(h.deps, {
        walletAddress: REQUESTER.publicKey(),
        body: { request_id: {} },
      }),
    ).rejects.toMatchObject({ status: 400, code: "invalid_request_id" });
  });

  it("marks OPEN with real funding_tx_hash only after verified chain Funded + matching confirmed envelope", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    const prep = await prepareEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id },
    });
    const signedXdr = buildCreateRequestXdr({
      source: REQUESTER.publicKey(),
      chainRequestId: row.chain_request_id,
      rewardStroops: BigInt(row.reward_stroops as string),
      expiresAtUnixSeconds: Math.floor(Date.parse(row.expires_at) / 1000),
      metadataHashHex: row.metadata_hash,
      sequence: "1001",
      signWith: REQUESTER,
    });
    expect(signedXdr).not.toBe(prep.unsigned_xdr);
    const hash = h.chain.simulateConfirmedCreateTx(row, signedXdr, 65_099_123);

    const sync = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id, tx_hash: hash },
    });
    expect(sync.outcome).toBe("confirmed");
    expect(sync.request.status).toBe("OPEN");
    expect(sync.request.funding_tx_hash).toBe(hash);
    expect(sync.confirmedTxHash).toBe(hash);
    expect(sync.confirmedLedger).toBe(65_099_123);
    expect(sync.contractTokenBalanceStroops).toBe("100000000");

    const txs = await h.store.listFundTransactions(row.id);
    expect(
      txs.some((t) => t.tx_hash === hash && t.status === "CONFIRMED"),
    ).toBe(true);

    const buildsBefore = h.chain.buildCount;
    const prepAgain = await prepareEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id },
    });
    expect(prepAgain.mode).toBe("already_confirmed");
    expect(prepAgain.unsigned_xdr).toBeNull();
    expect(h.chain.buildCount).toBe(buildsBefore);

    const [p1, p2] = await Promise.all([
      prepareEscrowFunding(h.deps, {
        walletAddress: REQUESTER.publicKey(),
        body: { request_id: row.id },
      }),
      prepareEscrowFunding(h.deps, {
        walletAddress: REQUESTER.publicKey(),
        body: { request_id: row.id },
      }),
    ]);
    expect(p1.mode).toBe("already_confirmed");
    expect(p2.mode).toBe("already_confirmed");
    expect(h.chain.buildCount).toBe(buildsBefore);
  });

  it("never sets funding_tx_hash or OPEN from an unverified or mismatched hash; uses request_created event fallback", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    h.chain.record = {
      requester: row.requester_wallet,
      rewardAmountStroops: BigInt(row.reward_stroops as string),
      expiresAtUnixSeconds: Math.floor(Date.parse(row.expires_at) / 1000),
      metadataHashHex: row.metadata_hash,
      status: "Funded",
      contributor: null,
    };
    const wrongHash = "ee".repeat(32);
    const wrongXdr = buildCreateRequestXdr({
      source: REQUESTER.publicKey(),
      chainRequestId: row.chain_request_id,
      rewardStroops: BigInt(row.reward_stroops as string) + 50n,
      expiresAtUnixSeconds: Math.floor(Date.parse(row.expires_at) / 1000),
      metadataHashHex: row.metadata_hash,
    });
    h.chain.txInfos.set(wrongHash, {
      found: true,
      source: "rpc",
      success: true,
      ledger: 65_010_002,
      closedAtUnixSeconds: NOW_UNIX,
      envelopeXdr: wrongXdr,
      failureDetail: null,
    });

    const pendingSync = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id, tx_hash: wrongHash },
    });
    expect(pendingSync.outcome).toBe("pending");
    expect(pendingSync.request.status).toBe("FUNDING_PENDING");
    expect(pendingSync.request.funding_tx_hash).toBeNull();
    const txRow = (await h.store.listFundTransactions(row.id)).find(
      (t) => t.tx_hash === wrongHash,
    );
    expect(txRow?.status).toBe("UNKNOWN");

    const realXdr = await signedEnvelopeForRow(row);
    const realHash = transactionHashFromXdr(realXdr);
    h.chain.txInfos.set(realHash, {
      found: true,
      source: "horizon",
      success: true,
      ledger: 65_010_003,
      closedAtUnixSeconds: NOW_UNIX - 5,
      envelopeXdr: realXdr,
      failureDetail: null,
    });
    h.chain.eventTxHash = realHash;

    const recovered = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id },
    });
    expect(recovered.outcome).toBe("confirmed");
    expect(recovered.request.funding_tx_hash).toBe(realHash);
    expect(recovered.request.status).toBe("OPEN");
  });

  it("refuses MISMATCH and SETTLED_OTHER chain states without overwriting lifecycle statuses", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    h.chain.record = {
      requester: row.requester_wallet,
      rewardAmountStroops: BigInt(row.reward_stroops as string) + 1n,
      expiresAtUnixSeconds: Math.floor(Date.parse(row.expires_at) / 1000),
      metadataHashHex: row.metadata_hash,
      status: "Funded",
      contributor: null,
    };
    const mismatch = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id },
    });
    expect(mismatch.outcome).toBe("reconciliation_required");
    expect(mismatch.chainEscrowStatus).toBe("MISMATCH");
    expect(mismatch.request.funding_tx_hash).toBeNull();

    const row2 = await seedDraftRow(h);
    await h.store.updateRequest(row2.id, { status: "PAID" });
    h.chain.record = {
      requester: row2.requester_wallet,
      rewardAmountStroops: BigInt(row2.reward_stroops as string),
      expiresAtUnixSeconds: Math.floor(Date.parse(row2.expires_at) / 1000),
      metadataHashHex: row2.metadata_hash,
      status: "Paid",
      contributor: OTHER_WALLET.publicKey(),
    };
    const settled = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row2.id },
    });
    expect(settled.outcome).toBe("reconciliation_required");
    expect(settled.request.status).toBe("PAID");
  });

  it("keeps recent NOT_FOUND hashes in flight within grace window and fails them after timeout", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    const hash = "cd".repeat(32);

    const fresh = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id, tx_hash: hash },
    });
    expect(fresh.outcome).toBe("pending");
    expect(fresh.request.status).toBe("FUNDING_PENDING");

    h.setNow(NOW_UNIX + TX_NOT_FOUND_GRACE_SECONDS + 5);
    const expiredWindow = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id },
    });
    expect(expiredWindow.outcome).toBe("failed");
    expect(expiredWindow.request.status).toBe("FUNDING_FAILED");
    expect(expiredWindow.request.funding_tx_hash).toBeNull();
    const txRow = (await h.store.listFundTransactions(row.id)).find(
      (t) => t.tx_hash === hash,
    );
    expect(txRow?.status).toBe("FAILED");
  });

  it("marks failed on-chain tx FUNDING_FAILED and retries with same request_id and chain_request_id", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    const failedHash = "ef".repeat(32);
    h.chain.txInfos.set(failedHash, {
      found: true,
      source: "rpc",
      success: false,
      ledger: 65_010_010,
      closedAtUnixSeconds: NOW_UNIX,
      envelopeXdr: null,
      failureDetail: "Contract error RequestExists",
    });
    const failed = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id, tx_hash: failedHash },
    });
    expect(failed.outcome).toBe("failed");
    expect(failed.request.status).toBe("FUNDING_FAILED");
    expect(failed.retryable).toBe(true);

    const prep = await prepareEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id },
    });
    expect(prep.mode).toBe("sign_required");
    expect(prep.request.id).toBe(row.id);
    expect(prep.request.chain_request_id).toBe(row.chain_request_id);
    expect(h.store.insertCount).toBe(1);
    expect(h.store.rows.get(row.id)?.status).toBe("FUNDING_PENDING");
  });

  it("honors submission_error only when chain also reports tx not found", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    const rejectedHash = "ab".repeat(32);

    const rejected = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: {
        request_id: row.id,
        tx_hash: rejectedHash,
        submission_error: "tx_insufficient_fee preflight rejection",
      },
    });
    expect(rejected.outcome).toBe("failed");
    expect(rejected.request.status).toBe("FUNDING_FAILED");

    const xdrStr = buildCreateRequestXdr({
      source: REQUESTER.publicKey(),
      chainRequestId: row.chain_request_id,
      rewardStroops: BigInt(String(row.reward_stroops)),
      expiresAtUnixSeconds: Math.floor(Date.parse(row.expires_at) / 1000),
      metadataHashHex: row.metadata_hash,
      signWith: REQUESTER,
    });
    const actualHash = transactionHashFromXdr(xdrStr);
    h.chain.txInfos.set(actualHash, {
      found: true,
      source: "rpc",
      success: true,
      ledger: 65_010_011,
      closedAtUnixSeconds: NOW_UNIX,
      envelopeXdr: xdrStr,
      failureDetail: null,
    });
    const despiteError = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: {
        request_id: row.id,
        tx_hash: actualHash,
        submission_error: "client claimed broadcast error but chain landed it",
      },
    });
    expect(despiteError.outcome).toBe("pending");
    expect(despiteError.request.status).toBe("FUNDING_PENDING");
    expect(despiteError.request.funding_tx_hash).toBeNull();
  });

  it("cancelled before broadcast returns DRAFT, but cannot cancel an in-flight candidate tx", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    await h.store.updateRequest(row.id, { status: "FUNDING_PENDING" });

    const inflightHash = "ba".repeat(32);
    await h.store.upsertFundTransaction({
      request_id: row.id,
      tx_hash: inflightHash,
      status: "SUBMITTED",
    });
    const cancelWhileInflight = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id, cancelled: true, tx_hash: inflightHash },
    });
    expect(cancelWhileInflight.outcome).toBe("pending");
    expect(cancelWhileInflight.request.status).toBe("FUNDING_PENDING");
    expect(cancelWhileInflight.request.funding_tx_hash).toBeNull();

    const row2 = await seedDraftRow(h);
    await h.store.updateRequest(row2.id, { status: "FUNDING_PENDING" });
    const cancelled = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row2.id, cancelled: true },
    });
    expect(cancelled.outcome).toBe("cancelled");
    expect(cancelled.request.status).toBe("DRAFT");
  });

  it("resets stale FUNDING_PENDING with no candidates on explicit sync and allows fresh prepare", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    await h.store.updateRequest(row.id, { status: "FUNDING_PENDING" });
    const res = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id },
    });
    expect(res.outcome).toBe("ready_to_sign");
    expect(res.request.status).toBe("DRAFT");

    await h.store.updateRequest(row.id, { status: "FUNDING_PENDING" });
    const prep = await prepareEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id },
    });
    expect(prep.mode).toBe("sign_required");
    expect(prep.request.id).toBe(row.id);
  });

  it("flags metadata tampering as RECONCILIATION_REQUIRED persistently on repeat sync and prepare", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    const stored = h.store.rows.get(row.id)!;
    stored.title = "Tampered title after commitment";
    stored.updated_at = stored.updated_at;

    const first = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id },
    });
    expect(first.outcome).toBe("reconciliation_required");
    expect(h.store.rows.get(row.id)?.status).toBe("RECONCILIATION_REQUIRED");

    const second = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id },
    });
    expect(second.outcome).toBe("reconciliation_required");
    expect(second.request.status).toBe("RECONCILIATION_REQUIRED");

    await expect(
      prepareEscrowFunding(h.deps, {
        walletAddress: REQUESTER.publicKey(),
        body: { request_id: row.id },
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: "reconciliation_required",
      requestId: row.id,
    });
  });

  it("blocks rows whose stored contract_id differs from server escrow contract", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    await h.store.updateRequest(row.id, { contract_id: OTHER_CONTRACT_ID });
    const sync = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id },
    });
    expect(sync.outcome).toBe("reconciliation_required");
    await expect(
      prepareEscrowFunding(h.deps, {
        walletAddress: REQUESTER.publicKey(),
        body: { request_id: row.id },
      }),
    ).rejects.toMatchObject({
      code: "reconciliation_required",
      requestId: row.id,
    });
  });

  it("pauses prepare and retry when DB has confirmed hash but RPC temporarily returns NOT_CREATED", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    const xdrStr = await signedEnvelopeForRow(row);
    const hash = h.chain.simulateConfirmedCreateTx(row, xdrStr);
    await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id },
    });
    expect(h.store.rows.get(row.id)?.status).toBe("OPEN");
    expect(hash).toHaveLength(64);

    h.chain.record = null;
    const prep = await prepareEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id },
    }).catch((err: unknown) => err);
    expect(prep).toBeInstanceOf(FundingError);
    expect((prep as FundingError).code).toBe("funding_in_progress");
    expect(h.store.rows.get(row.id)?.funding_tx_hash).toBe(hash);
  });

  it("labels EXPIRED only when reference time passes expires_at and rejects prepare after expiry", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    const xdrStr = await signedEnvelopeForRow(row);
    h.chain.simulateConfirmedCreateTx(row, xdrStr);

    h.setNow(NOW_UNIX + 3600);
    const atBoundary = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id },
    });
    expect(atBoundary.request.status).toBe("OPEN");

    h.setNow(NOW_UNIX + 3601);
    h.chain.latestCloseTime = NOW_UNIX + 3601;
    await h.store.updateRequest(row.id, { funding_tx_hash: null });
    const afterBoundary = await syncEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { request_id: row.id },
    });
    expect(afterBoundary.request.status).toBe("EXPIRED");

    const h2 = makeService({ nowUnix: NOW_UNIX + 3600 });
    const expiredDraftRow = await seedDraftRow(h2);
    await expect(
      prepareEscrowFunding(h2.deps, {
        walletAddress: REQUESTER.publicKey(),
        body: { request_id: expiredDraftRow.id },
      }),
    ).rejects.toMatchObject({ code: "expired_unfunded" });
    expect(h2.store.rows.get(expiredDraftRow.id)?.status).toBe(
      "FUNDING_FAILED",
    );
  });

  it("attaches requestId to post-insert prepare failures so retries reuse the row", async () => {
    const h = makeService();
    h.chain.corruptBuildReward = true;
    const err = await prepareEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { draft: sampleDraft() },
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FundingError);
    const fErr = err as FundingError;
    expect(fErr.code).toBe("prepare_failed");
    expect(fErr.requestId).toBeTruthy();
    expect(h.store.insertCount).toBe(1);
  });

  it("attaches requestId when buildPreparedCreateRequestXdr throws wallet_account_unfunded", async () => {
    const h = makeService();
    h.chain.buildPreparedCreateRequestXdr = async () => {
      throw new FundingError(
        400,
        "wallet_account_unfunded",
        "Fund account with Friendbot first.",
      );
    };
    const err = (await prepareEscrowFunding(h.deps, {
      walletAddress: REQUESTER.publicKey(),
      body: { draft: sampleDraft() },
    }).catch((e: unknown) => e)) as FundingError;
    expect(err).toBeInstanceOf(FundingError);
    expect(err.code).toBe("wallet_account_unfunded");
    expect(err.requestId).toBeTruthy();
    expect(h.store.rows.get(err.requestId!)?.status).toBeDefined();
    expect(h.store.insertCount).toBe(1);
  });
});

describe("HTTP funding auth and error responses", () => {
  const secret = "unit-test-only-jwt-secret-at-least-32-chars-long";

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function stubEnv() {
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54421");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "unit-test-service-role-dummy");
    vi.stubEnv("SUPABASE_JWT_SECRET", secret);
    vi.stubEnv("NEXT_PUBLIC_ESCROW_CONTRACT_ID", CONTRACT_ID);
  }

  it("rejects missing or invalid bearer tokens with 401 and no-store cache header", async () => {
    stubEnv();
    const noAuth = await readAuthenticatedFundingRequest(
      new Request("http://localhost/api/escrow/funding/prepare", {
        method: "POST",
        body: "{}",
      }),
    );
    expect(noAuth).toBeInstanceOf(Response);
    expect((noAuth as Response).status).toBe(401);
    expect((noAuth as Response).headers.get("cache-control")).toBe("no-store");

    const badAuth = await readAuthenticatedFundingRequest(
      new Request("http://localhost/api/escrow/funding/prepare", {
        method: "POST",
        headers: { Authorization: "Bearer not.a.jwt" },
        body: "{}",
      }),
    );
    expect((badAuth as Response).status).toBe(401);
  });

  it("authenticates a real signed wallet session JWT and extracts wallet_address", async () => {
    stubEnv();
    const { token } = signWalletSession(REQUESTER.publicKey(), {
      jwtSecret: secret,
    });
    const res = await readAuthenticatedFundingRequest(
      new Request("http://localhost/api/escrow/funding/prepare", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ request_id: randomUUID() }),
      }),
    );
    expect(res).not.toBeInstanceOf(Response);
    if (!(res instanceof Response)) {
      expect(res.walletAddress).toBe(REQUESTER.publicKey());
      expect(res.contractId).toBe(CONTRACT_ID);
    }
  });

  it("enforces 16KB body cap, JSON object validation, and safe error shapes", async () => {
    stubEnv();
    const { token } = signWalletSession(REQUESTER.publicKey(), {
      jwtSecret: secret,
    });
    const big = await readAuthenticatedFundingRequest(
      new Request("http://localhost/api/escrow/funding/prepare", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ pad: "x".repeat(20_000) }),
      }),
    );
    expect((big as Response).status).toBe(413);

    const arrayBody = await readAuthenticatedFundingRequest(
      new Request("http://localhost/api/escrow/funding/prepare", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: "[]",
      }),
    );
    expect((arrayBody as Response).status).toBe(400);

    const errRes = fundingErrorResponse(
      new FundingError(409, "funding_in_progress", "Busy", {
        requestId: "row-uuid",
      }),
    );
    expect(errRes.status).toBe(409);
    expect(await errRes.json()).toEqual({
      error: {
        code: "funding_in_progress",
        message: "Busy",
        request_id: "row-uuid",
      },
    });

    const unknownErr = fundingErrorResponse(new Error("secret internal stack"));
    expect(unknownErr.status).toBe(500);
    const body = (await unknownErr.json()) as { error: { message: string } };
    expect(body.error.message).not.toContain("secret internal stack");

    const walletErr = fundingErrorResponse(
      new WalletError("server_misconfigured", "Missing secret"),
    );
    expect(walletErr.status).toBe(503);
  });
});

describe("browser runFundingFlow orchestration", () => {
  it("never marks OPEN locally: broadcast PENDING with non-confirming sync stays FUNDING_PENDING", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    const unsigned = buildCreateRequestXdr({
      source: REQUESTER.publicKey(),
      chainRequestId: row.chain_request_id,
      rewardStroops: BigInt(String(row.reward_stroops)),
      expiresAtUnixSeconds: Math.floor(Date.parse(row.expires_at) / 1000),
      metadataHashHex: row.metadata_hash,
    });
    const snapshot: FundingRowSnapshotLike = {
      id: row.id,
      chain_request_id: row.chain_request_id,
      requester_wallet: row.requester_wallet,
      title: row.title,
      reward_stroops: String(row.reward_stroops),
      expires_at: row.expires_at,
      metadata_hash: row.metadata_hash,
      status: "FUNDING_PENDING",
      contract_id: CONTRACT_ID,
      funding_tx_hash: null,
      payout_tx_hash: null,
      refund_tx_hash: null,
      selected_submission_id: null,
      last_synced_at: null,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
    const prep: FundingPrepareResult = {
      mode: "sign_required",
      request: snapshot,
      unsigned_xdr: unsigned,
      network_passphrase: TESTNET_NETWORK_PASSPHRASE,
      contract_id: CONTRACT_ID,
      estimated_fee_stroops: "1000",
      message: "Ready",
    };
    const fetchFn = vi.fn(async (url: RequestInfo | URL) => {
      const str = String(url);
      if (str.includes("/prepare")) return jsonResponse(prep);
      return jsonResponse(
        makeSyncResult(snapshot, {
          outcome: "pending",
          request: snapshot,
          submittedTxHash: "a".repeat(64),
        }),
      );
    }) as unknown as typeof fetch;

    const broadcastTransaction = vi.fn(async () => ({
      status: "PENDING",
      hash: "a".repeat(64),
    }));
    const signTransaction = vi.fn(async (xdrStr: string) => {
      const tx = TransactionBuilder.fromXDR(xdrStr, TESTNET_NETWORK_PASSPHRASE);
      tx.sign(REQUESTER);
      return { signedTxXdr: tx.toXDR(), signerAddress: REQUESTER.publicKey() };
    });

    const result = await runFundingFlow(
      {
        token: "jwt-token",
        sessionWallet: REQUESTER.publicKey(),
        requestId: row.id,
      },
      {
        fetchFn,
        signTransaction,
        broadcastTransaction,
        sleep: async () => {},
        pollIntervalMs: 1,
        maxPolls: 2,
      },
    );
    expect(result.outcome).toBe("pending");
    expect(result.request.status).toBe("FUNDING_PENDING");
    expect(result.request.funding_tx_hash).toBeNull();
    expect(signTransaction).toHaveBeenCalledTimes(1);
    expect(broadcastTransaction).toHaveBeenCalledTimes(1);
  });

  it("resolves confirmed only from server-verified sync result after real signing and broadcast", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    const unsigned = buildCreateRequestXdr({
      source: REQUESTER.publicKey(),
      chainRequestId: row.chain_request_id,
      rewardStroops: BigInt(String(row.reward_stroops)),
      expiresAtUnixSeconds: Math.floor(Date.parse(row.expires_at) / 1000),
      metadataHashHex: row.metadata_hash,
    });
    const baseSnap: FundingRowSnapshotLike = {
      id: row.id,
      chain_request_id: row.chain_request_id,
      requester_wallet: row.requester_wallet,
      title: row.title,
      reward_stroops: String(row.reward_stroops),
      expires_at: row.expires_at,
      metadata_hash: row.metadata_hash,
      status: "FUNDING_PENDING",
      contract_id: CONTRACT_ID,
      funding_tx_hash: null,
      payout_tx_hash: null,
      refund_tx_hash: null,
      selected_submission_id: null,
      last_synced_at: null,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
    const prep: FundingPrepareResult = {
      mode: "sign_required",
      request: baseSnap,
      unsigned_xdr: unsigned,
      network_passphrase: TESTNET_NETWORK_PASSPHRASE,
      contract_id: CONTRACT_ID,
      estimated_fee_stroops: "1000",
      message: "Ready",
    };
    let signedHash = "";
    const confirmedSnap: FundingRowSnapshotLike = {
      ...baseSnap,
      status: "OPEN",
      funding_tx_hash: null,
    };
    const fetchFn = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes("/prepare")) return jsonResponse(prep);
      return jsonResponse(
        makeSyncResult(
          { ...confirmedSnap, funding_tx_hash: signedHash },
          {
            outcome: "confirmed",
            chainEscrowStatus: "FUNDED",
            confirmedTxHash: signedHash,
            confirmedLedger: 65_100_000,
          },
        ),
      );
    }) as unknown as typeof fetch;

    const result = await runFundingFlow(
      {
        token: "jwt-token",
        sessionWallet: REQUESTER.publicKey(),
        draft: sampleDraft(),
      },
      {
        fetchFn,
        signTransaction: async (xdrStr) => {
          const tx = TransactionBuilder.fromXDR(
            xdrStr,
            TESTNET_NETWORK_PASSPHRASE,
          );
          tx.sign(REQUESTER);
          signedHash = transactionHashFromXdr(tx.toXDR());
          return {
            signedTxXdr: tx.toXDR(),
            signerAddress: REQUESTER.publicKey(),
          };
        },
        broadcastTransaction: async () => ({ status: "PENDING" }),
        sleep: async () => {},
        maxPolls: 2,
      },
    );
    expect(result.outcome).toBe("confirmed");
    expect(result.request.status).toBe("OPEN");
    expect(result.request.funding_tx_hash).toBe(signedHash);
    expect(result.confirmedLedger).toBe(65_100_000);
  });

  it("on user rejection never broadcasts and tells server to cancel unbroadcast attempt", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    const unsigned = buildCreateRequestXdr({
      source: REQUESTER.publicKey(),
      chainRequestId: row.chain_request_id,
      rewardStroops: BigInt(String(row.reward_stroops)),
      expiresAtUnixSeconds: Math.floor(Date.parse(row.expires_at) / 1000),
      metadataHashHex: row.metadata_hash,
    });
    const snap: FundingRowSnapshotLike = {
      id: row.id,
      chain_request_id: row.chain_request_id,
      requester_wallet: row.requester_wallet,
      title: row.title,
      reward_stroops: String(row.reward_stroops),
      expires_at: row.expires_at,
      metadata_hash: row.metadata_hash,
      status: "DRAFT",
      contract_id: CONTRACT_ID,
      funding_tx_hash: null,
      payout_tx_hash: null,
      refund_tx_hash: null,
      selected_submission_id: null,
      last_synced_at: null,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
    const fetchFn = vi.fn(
      async (_url: RequestInfo | URL, init?: RequestInit) => {
        void _url;
        const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        if ("request_id" in parsed && parsed.cancelled === true) {
          return jsonResponse(
            makeSyncResult(snap, {
              outcome: "cancelled",
              request: { ...snap, status: "DRAFT" },
              message: "Signing was cancelled.",
            }),
          );
        }
        throw new Error(`Unexpected body ${JSON.stringify(parsed)}`);
      },
    ) as unknown as typeof fetch;

    const fetchWithPrepare = (async (
      url: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      if (String(url).includes("/prepare")) {
        return jsonResponse({
          mode: "sign_required",
          request: snap,
          unsigned_xdr: unsigned,
          network_passphrase: TESTNET_NETWORK_PASSPHRASE,
          contract_id: CONTRACT_ID,
          estimated_fee_stroops: "1000",
          message: "Ready",
        });
      }
      return fetchFn(url, init);
    }) as typeof fetch;

    const broadcastTransaction = vi.fn(async () => ({ status: "PENDING" }));
    const result = await runFundingFlow(
      {
        token: "jwt-token",
        sessionWallet: REQUESTER.publicKey(),
        requestId: row.id,
      },
      {
        fetchFn: fetchWithPrepare,
        signTransaction: async () => {
          throw new WalletError("user_rejected", "User declined access");
        },
        broadcastTransaction,
      },
    );
    expect(result.outcome).toBe("cancelled");
    expect(broadcastTransaction).not.toHaveBeenCalled();
  });

  it("refuses tampered server-prepared XDR before prompting wallet signature", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    const badXdr = buildCreateRequestXdr({
      source: REQUESTER.publicKey(),
      chainRequestId: row.chain_request_id,
      rewardStroops: 1n,
      expiresAtUnixSeconds: Math.floor(Date.parse(row.expires_at) / 1000),
      metadataHashHex: row.metadata_hash,
    });
    const snap: FundingRowSnapshotLike = {
      id: row.id,
      chain_request_id: row.chain_request_id,
      requester_wallet: row.requester_wallet,
      title: row.title,
      reward_stroops: String(row.reward_stroops),
      expires_at: row.expires_at,
      metadata_hash: row.metadata_hash,
      status: "FUNDING_PENDING",
      contract_id: CONTRACT_ID,
      funding_tx_hash: null,
      payout_tx_hash: null,
      refund_tx_hash: null,
      selected_submission_id: null,
      last_synced_at: null,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        mode: "sign_required",
        request: snap,
        unsigned_xdr: badXdr,
        network_passphrase: TESTNET_NETWORK_PASSPHRASE,
        contract_id: CONTRACT_ID,
        estimated_fee_stroops: null,
        message: "Ready",
      }),
    ) as unknown as typeof fetch;
    const signTransaction = vi.fn();

    const err = (await runFundingFlow(
      {
        token: "jwt-token",
        sessionWallet: REQUESTER.publicKey(),
        requestId: row.id,
      },
      { fetchFn, signTransaction },
    ).catch((e: unknown) => e)) as FundingError;

    expect(err).toBeInstanceOf(FundingError);
    expect(err.code).toBe("prepare_failed");
    expect(err.requestId).toBe(row.id);
    expect(signTransaction).not.toHaveBeenCalled();
  });

  it("handles already_confirmed and funding_in_progress without asking for another signature", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    const signedXdr = await signedEnvelopeForRow(row);
    const hash = transactionHashFromXdr(signedXdr);
    const openSnap: FundingRowSnapshotLike = {
      id: row.id,
      chain_request_id: row.chain_request_id,
      requester_wallet: row.requester_wallet,
      title: row.title,
      reward_stroops: String(row.reward_stroops),
      expires_at: row.expires_at,
      metadata_hash: row.metadata_hash,
      status: "OPEN",
      contract_id: CONTRACT_ID,
      funding_tx_hash: hash,
      payout_tx_hash: null,
      refund_tx_hash: null,
      selected_submission_id: null,
      last_synced_at: null,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
    const signTransaction = vi.fn();

    const alreadyFetch = (async () =>
      jsonResponse({
        mode: "already_confirmed",
        request: openSnap,
        unsigned_xdr: null,
        network_passphrase: TESTNET_NETWORK_PASSPHRASE,
        contract_id: CONTRACT_ID,
        estimated_fee_stroops: null,
        message: "Already funded",
      })) as unknown as typeof fetch;
    const already = await runFundingFlow(
      {
        token: "jwt-token",
        sessionWallet: REQUESTER.publicKey(),
        requestId: row.id,
      },
      { fetchFn: alreadyFetch, signTransaction },
    );
    expect(already.outcome).toBe("confirmed");
    expect(already.request.funding_tx_hash).toBe(hash);
    expect(signTransaction).not.toHaveBeenCalled();

    const busyFetch = (async (url: RequestInfo | URL) => {
      if (String(url).includes("/prepare")) {
        return jsonResponse(
          {
            error: {
              code: "funding_in_progress",
              message: "In flight",
              request_id: row.id,
            },
          },
          409,
        );
      }
      return jsonResponse(
        makeSyncResult(openSnap, {
          outcome: "confirmed",
          chainEscrowStatus: "FUNDED",
          confirmedTxHash: hash,
          confirmedLedger: 65_100_010,
        }),
      );
    }) as typeof fetch;
    const viaSync = await runFundingFlow(
      {
        token: "jwt-token",
        sessionWallet: REQUESTER.publicKey(),
        requestId: row.id,
      },
      { fetchFn: busyFetch, signTransaction, sleep: async () => {} },
    );
    expect(viaSync.outcome).toBe("confirmed");
    expect(signTransaction).not.toHaveBeenCalled();
  });

  it("returns failed promptly when RPC broadcast ERROR is corroborated as failed by chain", async () => {
    const h = makeService();
    const row = await seedDraftRow(h);
    const unsigned = buildCreateRequestXdr({
      source: REQUESTER.publicKey(),
      chainRequestId: row.chain_request_id,
      rewardStroops: BigInt(String(row.reward_stroops)),
      expiresAtUnixSeconds: Math.floor(Date.parse(row.expires_at) / 1000),
      metadataHashHex: row.metadata_hash,
    });
    const snap: FundingRowSnapshotLike = {
      id: row.id,
      chain_request_id: row.chain_request_id,
      requester_wallet: row.requester_wallet,
      title: row.title,
      reward_stroops: String(row.reward_stroops),
      expires_at: row.expires_at,
      metadata_hash: row.metadata_hash,
      status: "FUNDING_PENDING",
      contract_id: CONTRACT_ID,
      funding_tx_hash: null,
      payout_tx_hash: null,
      refund_tx_hash: null,
      selected_submission_id: null,
      last_synced_at: null,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
    const syncBodies: Array<Record<string, unknown>> = [];
    const fetchFn = (async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes("/prepare")) {
        return jsonResponse({
          mode: "sign_required",
          request: snap,
          unsigned_xdr: unsigned,
          network_passphrase: TESTNET_NETWORK_PASSPHRASE,
          contract_id: CONTRACT_ID,
          estimated_fee_stroops: null,
          message: "Ready",
        });
      }
      syncBodies.push(JSON.parse(String(init?.body)));
      return jsonResponse(
        makeSyncResult(
          { ...snap, status: "FUNDING_FAILED" },
          {
            outcome: "failed",
          },
        ),
      );
    }) as typeof fetch;

    const result = await runFundingFlow(
      {
        token: "jwt-token",
        sessionWallet: REQUESTER.publicKey(),
        requestId: row.id,
      },
      {
        fetchFn,
        signTransaction: async (xdrStr) => {
          const tx = TransactionBuilder.fromXDR(
            xdrStr,
            TESTNET_NETWORK_PASSPHRASE,
          );
          tx.sign(REQUESTER);
          return {
            signedTxXdr: tx.toXDR(),
            signerAddress: REQUESTER.publicKey(),
          };
        },
        broadcastTransaction: async () => ({
          status: "ERROR",
          errorMessage: "tx_failed (op_underfunded)",
        }),
      },
    );
    expect(result.outcome).toBe("failed");
    expect(syncBodies).toHaveLength(1);
    expect(syncBodies[0]).toHaveProperty(
      "submission_error",
      "tx_failed (op_underfunded)",
    );
  });

  it("propagates request_id from post-create prepare HTTP errors and syncRequestFunding passes bearer token", async () => {
    const reqId = randomUUID();
    const errorFetch = (async () =>
      jsonResponse(
        {
          error: {
            code: "wallet_account_unfunded",
            message: "Fund account first",
            request_id: reqId,
          },
        },
        400,
      )) as unknown as typeof fetch;
    const err = (await runFundingFlow(
      {
        token: "jwt-token",
        sessionWallet: REQUESTER.publicKey(),
        draft: sampleDraft(),
      },
      {
        fetchFn: errorFetch,
        signTransaction: async () => ({ signedTxXdr: "", signerAddress: "" }),
      },
    ).catch((e: unknown) => e)) as FundingError;
    expect(err.requestId).toBe(reqId);

    let seenAuth = "";
    let seenBody: unknown = null;
    const syncFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      seenAuth = String(
        (init?.headers as Record<string, string>)?.Authorization,
      );
      seenBody = JSON.parse(String(init?.body));
      return jsonResponse(
        makeSyncResult(
          {
            id: reqId,
            chain_request_id: "aa".repeat(32),
            requester_wallet: REQUESTER.publicKey(),
            title: "Title",
            reward_stroops: "100",
            expires_at: new Date((NOW_UNIX + 1000) * 1000).toISOString(),
            metadata_hash: "bb".repeat(32),
            status: "DRAFT",
            contract_id: CONTRACT_ID,
            funding_tx_hash: null,
            payout_tx_hash: null,
            refund_tx_hash: null,
            selected_submission_id: null,
            last_synced_at: null,
            created_at: new Date(NOW_UNIX * 1000).toISOString(),
            updated_at: new Date(NOW_UNIX * 1000).toISOString(),
          },
          { outcome: "cancelled" },
        ),
      );
    }) as unknown as typeof fetch;

    const res = await syncRequestFunding(
      { token: "my.jwt.token", requestId: reqId, cancelled: true },
      { fetchFn: syncFetch },
    );
    expect(res.outcome).toBe("cancelled");
    expect(seenAuth).toBe("Bearer my.jwt.token");
    expect(seenBody).toEqual({ request_id: reqId, cancelled: true });
  });
});

type FakeDbTx = {
  id: string;
  request_id: string;
  operation: string;
  tx_hash: string;
  status: string;
  ledger: number | null;
  error_message: string | null;
  created_at: string;
};

function makeFakeSupabaseTxClient(seed: FakeDbTx[]) {
  const rows = seed.map((row) => ({ ...row }));
  const box: {
    nextInsertError: { code: string } | null;
    nextInsertRows: FakeDbTx[];
  } = {
    nextInsertError: null,
    nextInsertRows: [],
  };
  const client = {
    from() {
      const filters: Record<string, unknown> = {};
      let mode: "select" | "insert" | "update" = "select";
      let payload: Record<string, unknown> = {};
      const filtered = () =>
        rows.filter((row) =>
          Object.entries(filters).every(
            ([key, value]) =>
              (row as unknown as Record<string, unknown>)[key] === value,
          ),
        );
      const execute = (single: boolean) => {
        if (mode === "select") {
          const matches = filtered();
          return {
            data: single ? (matches[0] ?? null) : matches,
            error: null,
          };
        }
        if (mode === "insert") {
          const row: FakeDbTx = {
            id: randomUUID(),
            request_id: String(payload.request_id),
            operation: String(payload.operation),
            tx_hash: String(payload.tx_hash),
            status: String(payload.status),
            ledger: (payload.ledger as number | null) ?? null,
            error_message: (payload.error_message as string | null) ?? null,
            created_at: new Date(NOW_UNIX * 1000).toISOString(),
          };
          if (box.nextInsertError) {
            const err = box.nextInsertError;
            box.nextInsertError = null;
            for (const extra of box.nextInsertRows) rows.push({ ...extra });
            box.nextInsertRows = [];
            return { data: null, error: err };
          }
          rows.push(row);
          return { data: { ...row }, error: null };
        }
        const target = filtered()[0];
        if (!target) return { data: null, error: null };
        Object.assign(target, payload);
        return { data: { ...target }, error: null };
      };
      const builder: Record<string, unknown> = {
        select: () => builder,
        insert: (values: Record<string, unknown>) => {
          mode = "insert";
          payload = values;
          return builder;
        },
        update: (values: Record<string, unknown>) => {
          mode = "update";
          payload = values;
          return builder;
        },
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return builder;
        },
        order: () => builder,
        limit: () => Promise.resolve({ data: filtered(), error: null }),
        maybeSingle: () => Promise.resolve(execute(true)),
        single: () => Promise.resolve(execute(true)),
      };
      return builder;
    },
  };
  return {
    store: createSupabaseEscrowFundingStore(
      client as unknown as Parameters<
        typeof createSupabaseEscrowFundingStore
      >[0],
    ),
    box,
  };
}

describe("Supabase funding store transaction rank and conflict rules", () => {
  const reqA = randomUUID();
  const reqB = randomUUID();
  const hash = "ab".repeat(32);

  function seedTx(overrides: Partial<FakeDbTx> = {}): FakeDbTx {
    return {
      id: randomUUID(),
      request_id: reqA,
      operation: "FUND",
      tx_hash: hash,
      status: "SUBMITTED",
      ledger: null,
      error_message: null,
      created_at: new Date(NOW_UNIX * 1000).toISOString(),
      ...overrides,
    };
  }

  it("advances SUBMITTED to CONFIRMED and never downgrades CONFIRMED", async () => {
    const { store } = makeFakeSupabaseTxClient([seedTx()]);
    const confirmed = await store.upsertFundTransaction({
      request_id: reqA,
      tx_hash: hash.toUpperCase(),
      status: "CONFIRMED",
      ledger: 65_123_456,
      error_message: null,
    });
    expect(confirmed.status).toBe("CONFIRMED");
    expect(confirmed.ledger).toBe(65_123_456);

    const downgrade = await store.upsertFundTransaction({
      request_id: reqA,
      tx_hash: hash,
      status: "FAILED",
      error_message: "late failure report",
    });
    expect(downgrade.status).toBe("CONFIRMED");
    expect(downgrade.ledger).toBe(65_123_456);
  });

  it("truncates error_message to 500 characters", async () => {
    const { store } = makeFakeSupabaseTxClient([]);
    const inserted = await store.upsertFundTransaction({
      request_id: reqA,
      tx_hash: hash,
      status: "FAILED",
      error_message: "x".repeat(900),
    });
    expect(inserted.error_message?.length).toBe(500);
  });

  it("rejects a tx_hash already linked to a different request with 409 tx_hash_conflict", async () => {
    const { store } = makeFakeSupabaseTxClient([
      seedTx({ request_id: reqB, status: "CONFIRMED", ledger: 100 }),
    ]);
    await expect(
      store.upsertFundTransaction({
        request_id: reqA,
        tx_hash: hash,
        status: "CONFIRMED",
      }),
    ).rejects.toMatchObject({ status: 409, code: "tx_hash_conflict" });
  });

  it("handles insert 23505 races for same request and conflicts for different request", async () => {
    const sameReqRow = seedTx({ status: "CONFIRMED", ledger: 555 });
    const sameClient = makeFakeSupabaseTxClient([]);
    sameClient.box.nextInsertError = { code: "23505" };
    sameClient.box.nextInsertRows = [sameReqRow];
    const recovered = await sameClient.store.upsertFundTransaction({
      request_id: reqA,
      tx_hash: hash,
      status: "SUBMITTED",
    });
    expect(recovered.status).toBe("CONFIRMED");
    expect(recovered.ledger).toBe(555);

    const diffClient = makeFakeSupabaseTxClient([]);
    diffClient.box.nextInsertError = { code: "23505" };
    diffClient.box.nextInsertRows = [seedTx({ request_id: reqB })];
    await expect(
      diffClient.store.upsertFundTransaction({
        request_id: reqA,
        tx_hash: hash,
        status: "SUBMITTED",
      }),
    ).rejects.toMatchObject({ status: 409, code: "tx_hash_conflict" });
  });
});

describe("envelopeXdrToBase64String normalizes RPC getTransaction XDR objects", () => {
  it("converts TransactionEnvelopeTx objects whose toXDR() returns raw Uint8Array bytes", () => {
    const rowFields = {
      chainRequestId: "56".repeat(32),
      rewardStroops: 50_000_000n,
      expiresAtUnixSeconds: NOW_UNIX + 900,
      metadataHashHex: "78".repeat(32),
    };
    const unsignedXdr = buildCreateRequestXdr({
      source: REQUESTER.publicKey(),
      ...rowFields,
    });
    const tx = TransactionBuilder.fromXDR(
      unsignedXdr,
      TESTNET_NETWORK_PASSPHRASE,
    );
    tx.sign(REQUESTER);
    const signedXdr = tx.toXDR();
    const expectedHash = transactionHashFromXdr(signedXdr);
    const expected = {
      sourceAddress: REQUESTER.publicKey(),
      contractId: CONTRACT_ID,
      ...rowFields,
    };

    const envUnion = xdr.TransactionEnvelope.fromXDR(
      Buffer.from(signedXdr, "base64"),
    );
    const rpcEnvelopeObj = (
      envUnion as unknown as { v1: Record<string, unknown> }
    ).v1;

    expect(typeof (rpcEnvelopeObj as { toXDR: () => unknown }).toXDR()).toBe(
      "object",
    );

    for (const candidate of [
      rpcEnvelopeObj,
      envUnion,
      Buffer.from(signedXdr, "base64"),
      signedXdr,
    ]) {
      const normalized = envelopeXdrToBase64String(candidate);
      expect(typeof normalized).toBe("string");
      const check = verifyCreateRequestTxEnvelope(normalized!, expected);
      expect(check).toEqual({ ok: true, txHash: expectedHash });
    }

    expect(envelopeXdrToBase64String(null)).toBeNull();
    expect(envelopeXdrToBase64String("")).toBeNull();
    expect(envelopeXdrToBase64String(new Uint8Array(0))).toBeNull();
    expect(envelopeXdrToBase64String({})).toBeNull();
  });
});

describe("findCreateRequestTxHashByEvent RPC cursor pagination", () => {
  let httpServer: Server | null = null;

  afterEach(async () => {
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
      httpServer = null;
    }
  });

  async function startMockRpc(
    handler: (
      params: Record<string, unknown>,
      callIndex: number,
    ) => Record<string, unknown>,
  ) {
    const calls: Array<Record<string, unknown>> = [];
    httpServer = createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => {
        raw += chunk;
      });
      req.on("end", () => {
        const body = JSON.parse(raw) as {
          id: string;
          method: string;
          params: Record<string, unknown>;
        };
        calls.push({ method: body.method, params: body.params });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: handler(body.params, calls.length),
          }),
        );
      });
    });
    await new Promise<void>((resolve) =>
      httpServer!.listen(0, "127.0.0.1", () => resolve()),
    );
    const addr = httpServer.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Mock RPC server failed to bind");
    }
    const gateway = createSorobanEscrowGateway({
      rpcUrl: `http://127.0.0.1:${addr.port}`,
    });
    return { gateway, calls };
  }

  it("pages with cursor-only requests after page 1 and returns matched tx hash", async () => {
    const targetHash = "AB".repeat(32).toLowerCase();
    const { gateway, calls } = await startMockRpc((_params, callIndex) => {
      if (callIndex === 1) return { cursor: "cursor-page-2", events: [] };
      return {
        cursor: "cursor-page-3",
        events: [{ txHash: targetHash.toUpperCase() }],
      };
    });

    const found = await gateway.findCreateRequestTxHashByEvent({
      contractId: CONTRACT_ID,
      chainRequestId: "ab".repeat(32),
      referenceLedger: 65_014_68,
    });

    expect(found).toBe(targetHash);
    expect(calls).toHaveLength(2);
    const p1 = calls[0].params as Record<string, unknown>;
    const p2 = calls[1].params as Record<string, unknown>;
    expect(p1.startLedger).toBe(65_014_68 - 100_000);
    expect(p1.endLedger).toBe(65_014_68);
    expect(p1.startLedger).toBeGreaterThanOrEqual(1);
    expect(p2.startLedger).toBeUndefined();
    expect(p2.endLedger).toBeUndefined();
    expect((p2.pagination as { cursor: string }).cursor).toBe("cursor-page-2");
    expect(Array.isArray(p2.filters)).toBe(true);
  });

  it("terminates when cursor repeats and returns null on RPC error or non-hex hash", async () => {
    const repeated = await startMockRpc(() => ({
      cursor: "same-cursor",
      events: [],
    }));
    expect(
      await repeated.gateway.findCreateRequestTxHashByEvent({
        contractId: CONTRACT_ID,
        chainRequestId: "ab".repeat(32),
        referenceLedger: 100,
      }),
    ).toBeNull();
    expect(repeated.calls).toHaveLength(2);

    httpServer = null;

    const badHash = await startMockRpc(() => ({
      events: [{ txHash: "not-a-hash" }],
    }));
    expect(
      await badHash.gateway.findCreateRequestTxHashByEvent({
        contractId: CONTRACT_ID,
        chainRequestId: "ab".repeat(32),
        referenceLedger: 100,
      }),
    ).toBeNull();
  });
});
