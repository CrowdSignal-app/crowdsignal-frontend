import {
  Address,
  Transaction,
  TransactionBuilder,
  scValToNative,
} from "@stellar/stellar-sdk";
import { TESTNET_NETWORK_PASSPHRASE } from "../wallet/constants";
import { isStellarAccountId, toHex } from "../funding/shared";
import type { PayoutExpectation, RefundExpectation } from "./shared";

type InvokeContractOp = {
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

function parseEnvelope(
  xdrOrTransaction: string | Transaction,
  networkPassphrase: string,
): { ok: true; tx: Transaction } | { ok: false; reason: string } {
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
    return { ok: true, tx };
  } catch {
    return { ok: false, reason: "Could not parse transaction envelope XDR." };
  }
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

function bytesArgToHex(value: unknown): string | null {
  if (value instanceof Uint8Array) return toHex(value);
  if (Array.isArray(value) && value.every((n) => typeof n === "number")) {
    return toHex(Uint8Array.from(value));
  }
  if (typeof value === "string" && /^[0-9a-fA-F]{64}$/.test(value)) {
    return value.toLowerCase();
  }
  return null;
}

function addressArgToString(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const candidate = value as Record<string, unknown>;
    if (typeof candidate.address === "string") return candidate.address;
  }
  try {
    return Address.fromScVal(
      value as Parameters<typeof Address.fromScVal>[0],
    ).toString();
  } catch {
    return null;
  }
}

function settlementOp(
  tx: Transaction,
  expected: { sourceAddress: string; contractId: string },
  functionName: string,
): { ok: true; op: InvokeContractOp } | { ok: false; reason: string } {
  if (tx.source !== expected.sourceAddress) {
    return {
      ok: false,
      reason: "Transaction source does not match requester.",
    };
  }
  if (!Array.isArray(tx.operations) || tx.operations.length !== 1) {
    return {
      ok: false,
      reason: `Expected exactly one operation in ${functionName} transaction.`,
    };
  }
  const op = tx.operations[0] as unknown as InvokeContractOp;
  if (op.type !== "invokeHostFunction") {
    return { ok: false, reason: "Operation is not an invokeHostFunction." };
  }
  const func = op.func;
  if (!func || func.type !== "hostFunctionTypeInvokeContract") {
    return { ok: false, reason: "Host function is not a contract invocation." };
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
  if (ic.functionName?.toString() !== functionName) {
    return { ok: false, reason: `Contract function is not ${functionName}.` };
  }
  return { ok: true, op };
}

export function verifyReleaseRewardTxEnvelope(
  xdrOrTransaction: string | Transaction,
  expected: PayoutExpectation,
  networkPassphrase: string = TESTNET_NETWORK_PASSPHRASE,
): { ok: true; txHash: string } | { ok: false; reason: string } {
  const parsed = parseEnvelope(xdrOrTransaction, networkPassphrase);
  if (!parsed.ok) return parsed;
  const checked = settlementOp(parsed.tx, expected, "release_reward");
  if (!checked.ok) return checked;
  const rawArgs = checked.op.func?.invokeContract?.args ?? [];
  if (rawArgs.length !== 2) {
    return { ok: false, reason: "release_reward expects exactly 2 arguments." };
  }
  let requestId: string | null = null;
  let contributor: string | null = null;
  try {
    requestId = bytesArgToHex(scValToNative(rawArgs[0]));
    contributor = addressArgToString(scValToNative(rawArgs[1]));
  } catch {
    return { ok: false, reason: "Could not decode release_reward arguments." };
  }
  if (!requestId || requestId !== expected.chainRequestId.toLowerCase()) {
    return { ok: false, reason: "release_reward chain_request_id mismatch." };
  }
  if (!contributor || !isStellarAccountId(contributor)) {
    return { ok: false, reason: "release_reward contributor is invalid." };
  }
  if (contributor !== expected.contributor) {
    return { ok: false, reason: "release_reward contributor mismatch." };
  }
  return { ok: true, txHash: toHex(parsed.tx.hash()) };
}

export function verifyRefundExpiredTxEnvelope(
  xdrOrTransaction: string | Transaction,
  expected: RefundExpectation,
  networkPassphrase: string = TESTNET_NETWORK_PASSPHRASE,
): { ok: true; txHash: string } | { ok: false; reason: string } {
  const parsed = parseEnvelope(xdrOrTransaction, networkPassphrase);
  if (!parsed.ok) return parsed;
  const checked = settlementOp(parsed.tx, expected, "refund_expired");
  if (!checked.ok) return checked;
  const rawArgs = checked.op.func?.invokeContract?.args ?? [];
  if (rawArgs.length !== 1) {
    return { ok: false, reason: "refund_expired expects exactly 1 argument." };
  }
  let requestId: string | null = null;
  try {
    requestId = bytesArgToHex(scValToNative(rawArgs[0]));
  } catch {
    return { ok: false, reason: "Could not decode refund_expired arguments." };
  }
  if (!requestId || requestId !== expected.chainRequestId.toLowerCase()) {
    return { ok: false, reason: "refund_expired chain_request_id mismatch." };
  }
  return { ok: true, txHash: toHex(parsed.tx.hash()) };
}
