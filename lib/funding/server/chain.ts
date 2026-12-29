import "server-only";

import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { TESTNET_NETWORK_PASSPHRASE } from "../../wallet/constants";
import type { SettlementChainGateway } from "../../settlement/chain-gateway";
import type { TxLookupInfo } from "../chain-gateway";
import { FundingError, NATIVE_XLM_SAC_TESTNET, hexToBytes } from "../shared";
import { parseEscrowRequestNative } from "../tx";

const FALLBACK_SIM_SOURCE =
  "GARY2XCYEQRZ3G62KJCULUHIANMGV6L7NSGCFZYG7IJ47VE6P2CDCHGC";

export function envelopeXdrToBase64String(raw: unknown): string | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (raw instanceof Uint8Array) {
    return raw.byteLength > 0 ? Buffer.from(raw).toString("base64") : null;
  }
  if (raw && typeof raw === "object") {
    const candidate = raw as {
      toXdr?: (format?: string) => unknown;
      toXDR?: (format?: string) => unknown;
    };
    const method =
      typeof candidate.toXdr === "function"
        ? candidate.toXdr
        : typeof candidate.toXDR === "function"
          ? candidate.toXDR
          : null;
    if (!method) return null;
    try {
      const out = method.call(raw, "base64");
      if (typeof out === "string") {
        return out.trim().length > 0 ? out.trim() : null;
      }
      if (out instanceof Uint8Array && out.byteLength > 0) {
        return Buffer.from(out).toString("base64");
      }
      return null;
    } catch {
      return null;
    }
  }
  return null;
}

interface HorizonTxResponse {
  successful?: unknown;
  ledger?: unknown;
  envelope_xdr?: unknown;
  created_at?: unknown;
}

export function createSorobanEscrowGateway(options?: {
  rpcUrl?: string;
  horizonUrl?: string;
}): SettlementChainGateway {
  const rpcUrl =
    (options?.rpcUrl ??
      process.env.NEXT_PUBLIC_SOROBAN_RPC_URL?.trim() ??
      "") ||
    "https://soroban-testnet.stellar.org";
  const horizonUrl =
    (options?.horizonUrl ??
      process.env.NEXT_PUBLIC_HORIZON_URL?.trim() ??
      "") ||
    "https://horizon-testnet.stellar.org";

  const allowHttp =
    rpcUrl.startsWith("http://127.0.0.1") ||
    rpcUrl.startsWith("http://localhost");
  const server = new rpc.Server(rpcUrl, { allowHttp });

  async function loadSourceAccount(preferredAddress: string): Promise<Account> {
    try {
      return await server.getAccount(preferredAddress);
    } catch {
      try {
        return await server.getAccount(FALLBACK_SIM_SOURCE);
      } catch {
        throw new FundingError(
          502,
          "chain_read_failed",
          "Could not load a source account from Stellar Testnet RPC.",
        );
      }
    }
  }

  async function fetchHorizonTx(txHash: string): Promise<{
    status: "found" | "not_found" | "unavailable";
    body?: HorizonTxResponse;
  }> {
    try {
      const response = await fetch(`${horizonUrl}/transactions/${txHash}`, {
        method: "GET",
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      });
      if (response.status === 404) return { status: "not_found" };
      if (!response.ok) return { status: "unavailable" };
      const body = (await response.json()) as HorizonTxResponse;
      return { status: "found", body };
    } catch {
      return { status: "unavailable" };
    }
  }

  function horizonBodyToTxInfo(
    body: HorizonTxResponse,
  ): Extract<TxLookupInfo, { found: true }> | null {
    if (typeof body.successful !== "boolean") return null;
    const createdMs =
      typeof body.created_at === "string"
        ? Date.parse(body.created_at)
        : Number.NaN;
    const ledger = typeof body.ledger === "number" ? body.ledger : null;
    return {
      found: true,
      source: "horizon",
      success: body.successful,
      ledger: ledger !== null && Number.isInteger(ledger) ? ledger : null,
      closedAtUnixSeconds: Number.isFinite(createdMs)
        ? Math.floor(createdMs / 1000)
        : null,
      envelopeXdr: envelopeXdrToBase64String(body.envelope_xdr),
      failureDetail: body.successful
        ? null
        : "Transaction failed on Stellar Testnet (Horizon successful=false).",
    };
  }

  return {
    async buildPreparedCreateRequestXdr(params) {
      let account: Account;
      try {
        account = await server.getAccount(params.requester);
      } catch {
        throw new FundingError(
          400,
          "wallet_account_unfunded",
          "Requester account was not found on Stellar Testnet. Fund the wallet with Friendbot and try again.",
        );
      }

      const contract = new Contract(params.contractId);
      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      })
        .addOperation(
          contract.call(
            "create_request",
            new Address(params.requester).toScVal(),
            nativeToScVal(hexToBytes(params.chainRequestId), {
              type: "bytes",
            }),
            nativeToScVal(params.rewardStroops, { type: "i128" }),
            nativeToScVal(BigInt(params.expiresAtUnixSeconds), {
              type: "u64",
            }),
            nativeToScVal(hexToBytes(params.metadataHashHex), {
              type: "bytes",
            }),
          ),
        )
        .setTimeout(180)
        .build();

      let prepared: Awaited<ReturnType<typeof server.prepareTransaction>>;
      try {
        prepared = await server.prepareTransaction(tx);
      } catch (err) {
        const detail =
          err instanceof Error
            ? err.message.slice(0, 260)
            : "simulation failed";
        throw new FundingError(
          502,
          "prepare_failed",
          `Soroban could not prepare create_request (simulation/footprint step failed): ${detail}`,
        );
      }

      const firstOp = prepared.operations[0] as
        { auth?: unknown[] } | undefined;
      const feeValue = (prepared as unknown as { fee?: string | bigint }).fee;
      return {
        unsignedXdr: prepared.toXDR(),
        feeStroops: feeValue !== undefined ? String(feeValue) : null,
        authEntryCount: Array.isArray(firstOp?.auth) ? firstOp.auth.length : 0,
      };
    },

    async simulateGetRequest(params) {
      const source = await loadSourceAccount(params.sourceAddress);
      const contract = new Contract(params.contractId);
      const simTx = new TransactionBuilder(source, {
        fee: BASE_FEE,
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      })
        .addOperation(
          contract.call(
            "get_request",
            nativeToScVal(hexToBytes(params.chainRequestId), {
              type: "bytes",
            }),
          ),
        )
        .setTimeout(30)
        .build();

      let sim: Awaited<ReturnType<typeof server.simulateTransaction>>;
      try {
        sim = await server.simulateTransaction(simTx);
      } catch (err) {
        const detail =
          err instanceof Error ? err.message.slice(0, 240) : "RPC error";
        throw new FundingError(
          502,
          "chain_read_failed",
          `Could not read escrow state from Soroban RPC: ${detail}`,
        );
      }

      if (!("result" in sim) || !sim.result?.retval) {
        const detail =
          "error" in sim && typeof sim.error === "string"
            ? `get_request simulation returned an error: ${sim.error.slice(0, 240)}`
            : "get_request simulation returned no result value.";
        throw new FundingError(502, "chain_read_failed", detail);
      }
      const retval = sim.result.retval;

      try {
        const record = parseEscrowRequestNative(scValToNative(retval));
        return { record, latestLedger: sim.latestLedger };
      } catch (err) {
        throw new FundingError(
          502,
          "chain_read_failed",
          err instanceof Error
            ? `Unexpected get_request value: ${err.message}`
            : "Unexpected get_request value.",
        );
      }
    },

    async getTokenBalanceStroops(params) {
      try {
        const source = await loadSourceAccount(params.sourceAddress);
        const sac = new Contract(
          params.tokenContractId || NATIVE_XLM_SAC_TESTNET,
        );
        const simTx = new TransactionBuilder(source, {
          fee: BASE_FEE,
          networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
        })
          .addOperation(
            sac.call("balance", new Address(params.contractId).toScVal()),
          )
          .setTimeout(30)
          .build();
        const sim = await server.simulateTransaction(simTx);
        if (!("result" in sim) || !sim.result?.retval) return null;
        const retval = sim.result.retval;
        const raw = scValToNative(retval);
        if (typeof raw === "bigint") return raw.toString();
        if (typeof raw === "number" && Number.isSafeInteger(raw))
          return String(raw);
        return null;
      } catch {
        return null;
      }
    },

    async getTransactionInfo(txHash: string): Promise<TxLookupInfo> {
      let rpcFound:
        Extract<TxLookupInfo, { found: true }> | { notFound: true } | null =
        null;
      let rpcTransportFailed = false;

      try {
        const res = await server.getTransaction(txHash);
        const status = String(res.status);
        if (status === "NOT_FOUND") {
          rpcFound = { notFound: true };
        } else if (status === "SUCCESS" || status === "FAILED") {
          const ledger =
            "ledger" in res && typeof res.ledger === "number"
              ? res.ledger
              : null;
          const closeTime =
            typeof (res as { latestLedgerCloseTime?: unknown })
              .latestLedgerCloseTime === "number"
              ? ((res as { latestLedgerCloseTime: number })
                  .latestLedgerCloseTime as number)
              : null;
          const rawEnvelope = (res as { envelopeXdr?: unknown }).envelopeXdr;
          let envelopeXdr: string | null =
            envelopeXdrToBase64String(rawEnvelope);

          if (!envelopeXdr) {
            const hz = await fetchHorizonTx(txHash);
            if (hz.status === "found" && hz.body) {
              const fromHz = horizonBodyToTxInfo(hz.body);
              if (fromHz?.envelopeXdr) {
                envelopeXdr = fromHz.envelopeXdr;
              }
            }
          }

          rpcFound = {
            found: true,
            source: "rpc",
            success: status === "SUCCESS",
            ledger,
            closedAtUnixSeconds: closeTime,
            envelopeXdr,
            failureDetail:
              status === "FAILED"
                ? "Transaction failed on Stellar Testnet (RPC status FAILED)."
                : null,
          };
        } else {
          rpcTransportFailed = true;
        }
      } catch {
        rpcTransportFailed = true;
      }

      if (rpcFound && "found" in rpcFound && rpcFound.envelopeXdr) {
        return rpcFound;
      }
      if (rpcFound && "notFound" in rpcFound) {
        const hz = await fetchHorizonTx(txHash);
        if (hz.status === "found" && hz.body) {
          const info = horizonBodyToTxInfo(hz.body);
          if (info) return info;
        }
        if (hz.status === "not_found" || hz.status === "unavailable") {
          return { found: false, source: "rpc" };
        }
      }

      if (rpcFound && "found" in rpcFound) {
        return rpcFound;
      }

      const hz = await fetchHorizonTx(txHash);
      if (hz.status === "found" && hz.body) {
        const info = horizonBodyToTxInfo(hz.body);
        if (info) return info;
      }
      if (hz.status === "not_found") {
        return { found: false, source: "horizon" };
      }

      throw new FundingError(
        502,
        "chain_read_failed",
        rpcTransportFailed
          ? "Stellar RPC and Horizon are unreachable for transaction lookup. Will not change request state."
          : "Transaction status could not be retrieved reliably.",
      );
    },

    async findCreateRequestTxHashByEvent(params) {
      return findEventTxHashByRequestId(
        rpcUrl,
        params.contractId,
        params.chainRequestId,
        "request_created",
        params.referenceLedger,
      );
    },

    async buildPreparedReleaseRewardXdr(params) {
      return buildPreparedSettlementXdr(server, params, "release_reward", [
        nativeToScVal(hexToBytes(params.chainRequestId), { type: "bytes" }),
        new Address(params.contributor).toScVal(),
      ]);
    },

    async buildPreparedRefundExpiredXdr(params) {
      return buildPreparedSettlementXdr(server, params, "refund_expired", [
        nativeToScVal(hexToBytes(params.chainRequestId), { type: "bytes" }),
      ]);
    },

    async findSettlementTxHashByEvent(params) {
      return findEventTxHashByRequestId(
        rpcUrl,
        params.contractId,
        params.chainRequestId,
        params.eventName,
        params.referenceLedger,
      );
    },
    async getLatestLedgerCloseTimeUnixSeconds() {
      try {
        const response = await fetch(
          `${horizonUrl}/ledgers?order=desc&limit=1`,
          {
            method: "GET",
            cache: "no-store",
            signal: AbortSignal.timeout(10_000),
          },
        );
        if (!response.ok) return null;
        const body = (await response.json()) as {
          _embedded?: { records?: Array<{ closed_at?: unknown }> };
        };
        const closedAt = body._embedded?.records?.[0]?.closed_at;
        if (typeof closedAt !== "string") return null;
        const ms = Date.parse(closedAt);
        return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
      } catch {
        return null;
      }
    },
  };
}

async function findEventTxHashByRequestId(
  rpcUrl: string,
  contractId: string,
  chainRequestId: string,
  eventName: "request_created" | "reward_released" | "expired_refunded",
  referenceLedger: number,
): Promise<string | null> {
  const topic0 = xdr.ScVal.scvSymbol(eventName).toXDR("base64");
  const topic1 = xdr.ScVal.scvBytes(
    Buffer.from(hexToBytes(chainRequestId)),
  ).toXDR("base64");
  const startLedger = Math.max(1, referenceLedger - 100_000);
  const filters = [
    {
      type: "contract",
      contractIds: [contractId],
      topics: [[topic0, topic1]],
    },
  ];
  let cursor: string | null = null;

  try {
    for (let page = 0; page < 25; page++) {
      const requestParams: Record<string, unknown> = { filters };
      if (cursor) {
        requestParams.pagination = { limit: 20, cursor };
      } else {
        requestParams.startLedger = startLedger;
        requestParams.endLedger = referenceLedger;
        requestParams.pagination = { limit: 20 };
      }

      const response = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: `cs-events-${page}`,
          method: "getEvents",
          params: requestParams,
        }),
      });
      if (!response.ok) return null;

      const json = (await response.json()) as {
        error?: unknown;
        result?: {
          cursor?: unknown;
          events?: Array<{ txHash?: unknown }>;
        };
      };
      if (json.error || !json.result) return null;

      const hashes = (json.result.events ?? [])
        .map((entry) => entry?.txHash)
        .filter(
          (hash): hash is string =>
            typeof hash === "string" && /^[0-9a-f]{64}$/i.test(hash),
        );
      if (hashes.length > 0) {
        return hashes[hashes.length - 1].toLowerCase();
      }

      const nextCursor =
        typeof json.result.cursor === "string" &&
        json.result.cursor.length > 0
          ? json.result.cursor
          : null;
      if (!nextCursor || nextCursor === cursor) return null;
      cursor = nextCursor;
    }
    return null;
  } catch {
    return null;
  }
}

async function buildPreparedSettlementXdr(
  server: rpc.Server,
  params: {
    requester: string;
    contractId: string;
  },
  functionName: "release_reward" | "refund_expired",
  args: xdr.ScVal[],
): Promise<{
  unsignedXdr: string;
  feeStroops: string | null;
  authEntryCount: number;
}> {
  let account: Account;
  try {
    account = await server.getAccount(params.requester);
  } catch {
    throw new FundingError(
      400,
      "wallet_account_unfunded",
      "Requester account was not found on Stellar Testnet. Fund the wallet with Friendbot and try again.",
    );
  }

  const contract = new Contract(params.contractId);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(functionName, ...args))
    .setTimeout(180)
    .build();

  let prepared: Awaited<ReturnType<typeof server.prepareTransaction>>;
  try {
    prepared = await server.prepareTransaction(tx);
  } catch (err) {
    const detail =
      err instanceof Error ? err.message.slice(0, 260) : "simulation failed";
    throw new FundingError(
      502,
      "prepare_failed",
      `Soroban could not prepare ${functionName} (simulation/footprint step failed): ${detail}`,
    );
  }

  const firstOp = prepared.operations[0] as
    { auth?: unknown[] } | undefined;
  const feeValue = (prepared as unknown as { fee?: string | bigint }).fee;
  return {
    unsignedXdr: prepared.toXDR(),
    feeStroops: feeValue !== undefined ? String(feeValue) : null,
    authEntryCount: Array.isArray(firstOp?.auth) ? firstOp.auth.length : 0,
  };
}
