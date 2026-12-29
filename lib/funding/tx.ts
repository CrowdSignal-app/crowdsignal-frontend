import {
  Address,
  Transaction,
  TransactionBuilder,
  scValToNative,
} from "@stellar/stellar-sdk";
import { TESTNET_NETWORK_PASSPHRASE } from "../wallet/constants";
import {
  isStellarAccountId,
  toHex,
  type CreateRequestTxExpectation,
} from "./shared";

export function transactionHashFromXdr(
  xdrBase64: string,
  networkPassphrase: string = TESTNET_NETWORK_PASSPHRASE,
): string {
  const parsed = TransactionBuilder.fromXDR(xdrBase64, networkPassphrase);
  return toHex(parsed.hash());
}

export type EscrowContractStatus = "Funded" | "Paid" | "Refunded";

export interface OnChainEscrowRecord {
  requester: string;
  rewardAmountStroops: bigint;
  expiresAtUnixSeconds: number;
  metadataHashHex: string;
  status: EscrowContractStatus;
  contributor: string | null;
}

export function parseEscrowStatus(value: unknown): EscrowContractStatus | null {
  const normalize = (candidate: unknown): EscrowContractStatus | null => {
    if (typeof candidate !== "string") return null;
    const lower = candidate.trim().toLowerCase();
    if (lower === "funded") return "Funded";
    if (lower === "paid") return "Paid";
    if (lower === "refunded") return "Refunded";
    return null;
  };

  const direct = normalize(value);
  if (direct) return direct;

  if (Array.isArray(value) && value.length > 0) {
    return normalize(value[0]);
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["tag", "name", "variant", "symbol"]) {
      if (key in record) {
        const fromField = normalize(record[key]);
        if (fromField) return fromField;
      }
    }
    const keys = Object.keys(record);
    if (keys.length === 1) return normalize(keys[0]);
  }
  return null;
}

function toBigIntStrict(value: unknown, field: string): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return BigInt(value);
  }
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    return BigInt(value.trim());
  }
  throw new Error(`Invalid ${field} in on-chain request record`);
}

function toHexBytesStrict(value: unknown, field: string): string {
  if (value instanceof Uint8Array) {
    if (value.byteLength !== 32) {
      throw new Error(`${field} must be 32 bytes`);
    }
    return toHex(value);
  }
  if (
    Array.isArray(value) &&
    value.length === 32 &&
    value.every((b) => typeof b === "number" && b >= 0 && b <= 255)
  ) {
    return toHex(Uint8Array.from(value));
  }
  if (typeof value === "string" && /^[0-9a-fA-F]{64}$/.test(value)) {
    return value.toLowerCase();
  }
  throw new Error(`Invalid ${field} bytes in on-chain request record`);
}

export function parseEscrowRequestNative(
  nativeValue: unknown,
): OnChainEscrowRecord | null {
  if (nativeValue === null || nativeValue === undefined) return null;

  let candidate: unknown = nativeValue;
  if (Array.isArray(candidate) && candidate.length === 1) {
    const inner = candidate[0];
    if (inner && typeof inner === "object" && "requester" in inner) {
      candidate = inner;
    }
  }

  if (!candidate || typeof candidate !== "object") {
    throw new Error("On-chain get_request returned an unexpected value shape");
  }

  const record = candidate as Record<string, unknown>;
  if (!isStellarAccountId(record.requester)) {
    throw new Error("On-chain request record is missing a valid requester");
  }

  const status = parseEscrowStatus(record.status);
  if (!status) {
    throw new Error("On-chain request record has an unrecognized status");
  }

  const reward = toBigIntStrict(record.reward_amount, "reward_amount");
  const expires = toBigIntStrict(record.expires_at, "expires_at");
  if (
    reward <= 0n ||
    expires < 0n ||
    expires > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    throw new Error(
      "On-chain request record has out-of-range amounts or expiry",
    );
  }

  const metadataHashHex = toHexBytesStrict(
    record.metadata_hash,
    "metadata_hash",
  );
  const contributor =
    record.contributor === null || record.contributor === undefined
      ? null
      : typeof record.contributor === "string"
        ? record.contributor
        : null;

  return {
    requester: record.requester,
    rewardAmountStroops: reward,
    expiresAtUnixSeconds: Number(expires),
    metadataHashHex,
    status,
    contributor,
  };
}

function bytesArgToHex(value: unknown): string | null {
  if (value instanceof Uint8Array) return toHex(value);
  if (Array.isArray(value) && value.every((n) => typeof n === "number")) {
    return toHex(Uint8Array.from(value));
  }
  return null;
}

function addressArgToString(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const candidate = value as Record<string, unknown>;
    if (typeof candidate.address === "string") return candidate.address;
  }
  return null;
}

function contractAddressToString(value: unknown): string | null {
  if (typeof value === "string") return value;
  try {
    return Address.fromScAddress(
      value as Parameters<typeof Address.fromScAddress>[0],
    ).toString();
  } catch {
    return null;
  }
}

export function verifyCreateRequestTxEnvelope(
  xdrOrTransaction: string | Transaction,
  expected: CreateRequestTxExpectation,
  networkPassphrase: string = TESTNET_NETWORK_PASSPHRASE,
): { ok: true; txHash: string } | { ok: false; reason: string } {
  try {
    let tx: Transaction;
    if (typeof xdrOrTransaction === "string") {
      const built = TransactionBuilder.fromXDR(
        xdrOrTransaction,
        networkPassphrase,
      );
      if (!(built instanceof Transaction)) {
        return { ok: false, reason: "Expected a non-fee-bump transaction." };
      }
      tx = built;
    } else if (xdrOrTransaction instanceof Transaction) {
      tx = xdrOrTransaction;
    } else {
      return { ok: false, reason: "Unsupported transaction envelope input." };
    }

    if (tx.source !== expected.sourceAddress) {
      return {
        ok: false,
        reason: "Transaction source does not match requester.",
      };
    }

    if (!Array.isArray(tx.operations) || tx.operations.length !== 1) {
      return {
        ok: false,
        reason: "Expected exactly one operation in create_request transaction.",
      };
    }

    const op = tx.operations[0] as unknown as {
      type?: string;
      func?: {
        type?: string;
        invokeContract?: {
          contractAddress?: unknown;
          functionName?: { toString(): string };
          args?: Parameters<typeof scValToNative>[0][];
        };
      };
    };

    if (op.type !== "invokeHostFunction") {
      return { ok: false, reason: "Operation is not an invokeHostFunction." };
    }

    const func = op.func;
    if (!func || func.type !== "hostFunctionTypeInvokeContract") {
      return {
        ok: false,
        reason: "Host function is not a contract invocation.",
      };
    }

    const ic = func.invokeContract;
    if (!ic || !Array.isArray(ic.args)) {
      return { ok: false, reason: "Missing invokeContract arguments." };
    }

    const contractAddress = contractAddressToString(ic.contractAddress);
    if (!contractAddress || contractAddress !== expected.contractId) {
      return {
        ok: false,
        reason: "Transaction targets a different escrow contract.",
      };
    }

    if (typeof ic.functionName?.toString !== "function") {
      return { ok: false, reason: "Missing contract function name." };
    }
    if (ic.functionName.toString() !== "create_request") {
      return {
        ok: false,
        reason: "Transaction does not invoke create_request.",
      };
    }

    if (ic.args.length !== 5) {
      return {
        ok: false,
        reason: "create_request expects exactly five arguments.",
      };
    }

    const requester = addressArgToString(scValToNative(ic.args[0]));
    const requestIdHex = bytesArgToHex(scValToNative(ic.args[1]));
    const reward = scValToNative(ic.args[2]);
    const expiresAt = scValToNative(ic.args[3]);
    const metadataHashHex = bytesArgToHex(scValToNative(ic.args[4]));

    if (requester !== expected.sourceAddress) {
      return {
        ok: false,
        reason:
          "create_request requester argument differs from expected wallet.",
      };
    }
    if (
      !requestIdHex ||
      requestIdHex !== expected.chainRequestId.toLowerCase()
    ) {
      return {
        ok: false,
        reason:
          "create_request request_id argument differs from expected request.",
      };
    }
    if (typeof reward !== "bigint" || reward !== expected.rewardStroops) {
      return {
        ok: false,
        reason: "create_request reward_amount does not match expected reward.",
      };
    }
    if (
      typeof expiresAt !== "bigint" ||
      expiresAt !== BigInt(expected.expiresAtUnixSeconds)
    ) {
      return {
        ok: false,
        reason: "create_request expires_at does not match stored expiry.",
      };
    }
    if (
      !metadataHashHex ||
      metadataHashHex !== expected.metadataHashHex.toLowerCase()
    ) {
      return {
        ok: false,
        reason:
          "create_request metadata_hash does not match stored metadata hash.",
      };
    }

    const hashBytes = tx.hash();
    const txHash = toHex(hashBytes);
    return { ok: true, txHash };
  } catch (err) {
    return {
      ok: false,
      reason:
        err instanceof Error
          ? `Could not decode transaction XDR: ${err.message}`
          : "Could not decode transaction XDR.",
    };
  }
}
