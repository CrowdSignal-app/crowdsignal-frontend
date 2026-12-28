export type WalletErrorCode =
  | "wallet_not_installed"
  | "user_rejected"
  | "wrong_network"
  | "account_mismatch"
  | "signature_invalid"
  | "challenge_expired"
  | "challenge_invalid"
  | "replay"
  | "session_expired"
  | "rpc_error"
  | "server_misconfigured"
  | "network_unreachable"
  | "unknown";

const APP_ERROR_CODES: readonly WalletErrorCode[] = [
  "wallet_not_installed",
  "user_rejected",
  "wrong_network",
  "account_mismatch",
  "signature_invalid",
  "challenge_expired",
  "challenge_invalid",
  "replay",
  "session_expired",
  "rpc_error",
  "server_misconfigured",
  "network_unreachable",
  "unknown",
];

const DEFAULT_MESSAGES: Record<WalletErrorCode, string> = {
  wallet_not_installed:
    "Freighter wallet extension was not detected in this browser.",
  user_rejected: "The wallet request was cancelled or declined.",
  wrong_network:
    "Wallet must be on Stellar Testnet. Chain actions are blocked on other networks.",
  account_mismatch:
    "The connected wallet account changed. Verify the current account before continuing.",
  signature_invalid:
    "Wallet signature could not be verified for this wallet address.",
  challenge_expired:
    "The ownership challenge expired. Request a fresh challenge and try again.",
  challenge_invalid:
    "The ownership challenge is invalid or does not match this domain and wallet.",
  replay:
    "This ownership challenge has already been used. Request a fresh challenge.",
  session_expired:
    "Your wallet session expired. Verify your wallet again to refresh it.",
  rpc_error: "Wallet or Supabase RPC request failed.",
  server_misconfigured:
    "Wallet authentication is temporarily unavailable due to server configuration.",
  network_unreachable:
    "Could not reach the server or wallet. Check your connection and try again.",
  unknown: "Wallet operation failed unexpectedly.",
};

const SERVER_CODE_MAP: Record<string, WalletErrorCode> = {
  wallet_not_installed: "wallet_not_installed",
  user_rejected: "user_rejected",
  wrong_network: "wrong_network",
  invalid_network: "wrong_network",
  account_mismatch: "account_mismatch",
  invalid_wallet: "signature_invalid",
  signature_invalid: "signature_invalid",
  invalid_signature: "signature_invalid",
  challenge_expired: "challenge_expired",
  challenge_invalid: "challenge_invalid",
  challenge_not_found: "challenge_invalid",
  challenge_domain_mismatch: "challenge_invalid",
  challenge_already_used: "replay",
  replay: "replay",
  session_expired: "session_expired",
  server_misconfigured: "server_misconfigured",
};

export class WalletError extends Error {
  readonly code: WalletErrorCode;

  constructor(
    code: WalletErrorCode,
    message?: string,
    options?: { cause?: unknown },
  ) {
    super(message || DEFAULT_MESSAGES[code], options);
    this.name = "WalletError";
    this.code = code;
  }
}

export function walletErrorInfo(error: unknown): {
  code: WalletErrorCode;
  message: string;
} {
  const mapped = mapWalletError(error);
  return { code: mapped.code, message: mapped.message };
}

function extractMessage(value: unknown): string {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return "";
  const record = value as Record<string, unknown>;
  for (const key of ["message", "error", "detail"]) {
    const candidate = record[key];
    if (typeof candidate === "string" && candidate) return candidate;
    if (candidate && typeof candidate === "object") {
      const nested = (candidate as Record<string, unknown>).message;
      if (typeof nested === "string" && nested) return nested;
    }
  }
  return "";
}

function extractNumericCode(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.code === "number" && Number.isFinite(record.code))
    return record.code;
  if (record.error && typeof record.error === "object") {
    const inner = (record.error as Record<string, unknown>).code;
    if (typeof inner === "number" && Number.isFinite(inner)) return inner;
  }
  return null;
}

function extractAppCode(value: unknown): WalletErrorCode | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const direct = typeof record.code === "string" ? record.code : null;
  const nested =
    record.error && typeof record.error === "object"
      ? typeof (record.error as Record<string, unknown>).code === "string"
        ? ((record.error as Record<string, unknown>).code as string)
        : null
      : null;
  for (const candidate of [direct, nested]) {
    if (!candidate) continue;
    if ((APP_ERROR_CODES as readonly string[]).includes(candidate)) {
      return candidate as WalletErrorCode;
    }
    if (SERVER_CODE_MAP[candidate]) return SERVER_CODE_MAP[candidate];
  }
  return null;
}

export function mapWalletError(
  input: unknown,
  fallback?: { defaultCode?: WalletErrorCode; defaultMessage?: string },
): WalletError {
  if (input instanceof WalletError) return input;

  const rawMessage = extractMessage(input).trim();
  const appCode = extractAppCode(input);
  if (appCode) {
    return new WalletError(appCode, rawMessage || DEFAULT_MESSAGES[appCode]);
  }

  const numericCode = extractNumericCode(input);
  const lower = rawMessage.toLowerCase();

  const isCancellation =
    numericCode === -4 ||
    /user declined|declined access|declined|rejected|denied|user cancel|cancelled by user|canceled by user|closed the popup|popup closed/i.test(
      lower,
    );

  if (isCancellation) {
    return new WalletError(
      "user_rejected",
      rawMessage || DEFAULT_MESSAGES.user_rejected,
    );
  }

  if (
    numericCode === -1 &&
    /node environment is not supported/i.test(rawMessage)
  ) {
    return new WalletError(
      "wallet_not_installed",
      DEFAULT_MESSAGES.wallet_not_installed,
    );
  }

  if (
    /not installed|extension not found|freighter.*not (?:found|installed|detected)|no freighter/i.test(
      lower,
    )
  ) {
    return new WalletError(
      "wallet_not_installed",
      DEFAULT_MESSAGES.wallet_not_installed,
    );
  }

  if (
    /network.*(mismatch|different|switch|passphrase)|passphrase.*(mismatch|different)|wrong network/i.test(
      lower,
    )
  ) {
    return new WalletError(
      "wrong_network",
      rawMessage || DEFAULT_MESSAGES.wrong_network,
    );
  }

  if (/jwt expired|session expired|token expired/i.test(lower)) {
    return new WalletError(
      "session_expired",
      rawMessage || DEFAULT_MESSAGES.session_expired,
    );
  }

  if (
    /failed to fetch|networkerror|fetch failed|econnrefused|enotfound/i.test(
      lower,
    )
  ) {
    return new WalletError(
      "network_unreachable",
      rawMessage || DEFAULT_MESSAGES.network_unreachable,
    );
  }

  const defaultCode = fallback?.defaultCode ?? "unknown";
  if (rawMessage && defaultCode !== "unknown") {
    return new WalletError(defaultCode, rawMessage);
  }
  if (rawMessage) {
    return new WalletError("unknown", rawMessage);
  }
  return new WalletError(
    defaultCode,
    fallback?.defaultMessage || DEFAULT_MESSAGES[defaultCode],
  );
}
