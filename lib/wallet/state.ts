import { SESSION_REFRESH_BUFFER_SECONDS } from "./constants";
import type { NetworkIdentity, WalletErrorInfo, WalletState } from "./types";

export const initialWalletState: WalletState = {
  status: "initializing",
  address: null,
  network: null,
  session: { status: "none" },
  lastError: null,
  notice: null,
  disconnectNotice: null,
  manuallyDisconnected: false,
};

export type WalletAction =
  | { type: "INIT_RESULT"; installed: boolean }
  | { type: "CONNECT_START" }
  | {
      type: "CONNECT_SUCCESS";
      address: string;
      network: NetworkIdentity | null;
    }
  | { type: "CONNECT_CANCELLED"; error: WalletErrorInfo }
  | { type: "CONNECT_FAILED"; error: WalletErrorInfo }
  | {
      type: "SYNC_WALLET";
      address: string | null;
      network: NetworkIdentity | null;
      nowMs: number;
    }
  | { type: "SESSION_VERIFY_START" }
  | {
      type: "SESSION_VERIFY_SUCCESS";
      token: string;
      expiresAt: string;
      nowMs: number;
    }
  | {
      type: "SESSION_VERIFY_CANCELLED";
      message: string;
    }
  | { type: "SESSION_VERIFY_FAILED"; error: WalletErrorInfo }
  | { type: "SESSION_EXPIRED"; reason: string; clearLastError?: boolean }
  | { type: "CLEAR_MESSAGES" }
  | {
      type: "USER_DISCONNECT";
      notice: string;
    };

function sessionIsUsable(
  session: WalletState["session"],
  nowMs: number,
): boolean {
  if (session.status !== "verified") return true;
  const expiresMs = Date.parse(session.expiresAt);
  if (!Number.isFinite(expiresMs)) return false;
  return expiresMs - nowMs > SESSION_REFRESH_BUFFER_SECONDS * 1000;
}

export function walletReducer(
  state: WalletState,
  action: WalletAction,
): WalletState {
  switch (action.type) {
    case "INIT_RESULT": {
      if (!action.installed) {
        return {
          ...initialWalletState,
          status: "not_installed",
        };
      }
      return {
        ...initialWalletState,
        status: "disconnected",
      };
    }

    case "CONNECT_START":
      return {
        ...state,
        status:
          state.status === "not_installed" ? "not_installed" : "connecting",
        lastError: null,
        notice: null,
        disconnectNotice: null,
      };

    case "CONNECT_SUCCESS": {
      const isTestnet = action.network?.isTestnet === true;
      return {
        ...state,
        status: "connected",
        address: action.address,
        network: action.network,
        session: { status: "none" },
        lastError: isTestnet
          ? null
          : {
              code: "wrong_network",
              message: `Wallet is on ${action.network?.label ?? "an unknown network"}. Switch Freighter to Testnet to verify ownership or use chain features.`,
            },
        notice: isTestnet
          ? null
          : "Wallet connected, but chain actions and Supabase session verification are blocked until Freighter is on Testnet.",
        disconnectNotice: null,
        manuallyDisconnected: false,
      };
    }

    case "CONNECT_CANCELLED":
      return {
        ...state,
        status: "disconnected",
        address: null,
        network: null,
        session: { status: "none" },
        lastError: action.error,
        notice:
          "Wallet connection was cancelled. No wallet is connected to CrowdSignal.",
        manuallyDisconnected: false,
      };

    case "CONNECT_FAILED": {
      const nextStatus =
        action.error.code === "wallet_not_installed"
          ? "not_installed"
          : "disconnected";
      return {
        ...state,
        status: nextStatus,
        address: null,
        network: null,
        session: { status: "none" },
        lastError: action.error,
        manuallyDisconnected: false,
      };
    }

    case "SYNC_WALLET": {
      if (state.manuallyDisconnected) {
        return state;
      }
      if (state.status === "connecting" || state.status === "not_installed") {
        return state;
      }

      const nextNetwork = action.network;
      const isTestnet = nextNetwork?.isTestnet === true;

      if (!action.address) {
        const wasConnected = state.status === "connected";
        return {
          ...state,
          status: wasConnected ? "disconnected" : "disconnected",
          address: null,
          network: nextNetwork,
          session: { status: "none" },
          notice: wasConnected
            ? "Wallet disconnected or revoked access for this site. Supabase session was cleared."
            : state.notice,
        };
      }

      const previousAddress = state.address;
      const accountChanged =
        state.status === "connected" &&
        previousAddress !== null &&
        previousAddress !== action.address;

      let nextSession = state.session;
      let lastError = state.lastError;
      let notice = state.notice;

      if (!isTestnet) {
        nextSession = { status: "none" };
        lastError = {
          code: "wrong_network",
          message: `Wallet is on ${nextNetwork?.label ?? "an unknown network"}. Switch Freighter to Testnet — CrowdSignal blocks chain actions and wallet-authenticated sessions on other networks.`,
        };
        notice =
          "CrowdSignal supports Stellar Testnet only. Switch your wallet network to Testnet to continue.";
      } else if (accountChanged) {
        nextSession = { status: "none" };
        lastError = {
          code: "account_mismatch",
          message:
            "Wallet account changed in Freighter. The previous session was discarded; verify the new account to load its data.",
        };
        notice = null;
      } else if (
        nextSession.status === "verified" &&
        (nextSession.walletAddress !== action.address ||
          !sessionIsUsable(nextSession, action.nowMs))
      ) {
        nextSession = {
          status: "expired",
          reason:
            nextSession.walletAddress !== action.address
              ? "Session account no longer matches the connected wallet."
              : "Wallet session expired. Verify your wallet to get a fresh session.",
        };
        lastError = null;
      }

      return {
        ...state,
        status: "connected",
        address: action.address,
        network: nextNetwork,
        session: nextSession,
        lastError,
        notice,
      };
    }

    case "SESSION_VERIFY_START":
      if (
        state.status !== "connected" ||
        !state.address ||
        !state.network?.isTestnet
      ) {
        return {
          ...state,
          session: { status: "none" },
          lastError: {
            code: "wrong_network",
            message:
              "Switch Freighter to Stellar Testnet before signing an ownership challenge.",
          },
        };
      }
      return {
        ...state,
        session: { status: "verifying" },
        lastError: null,
        notice: null,
      };

    case "SESSION_VERIFY_SUCCESS": {
      if (
        state.status !== "connected" ||
        !state.address ||
        !state.network?.isTestnet
      ) {
        return {
          ...state,
          session: { status: "none" },
          lastError: {
            code: "wrong_network",
            message:
              "Session discarded because the wallet is no longer connected on Stellar Testnet.",
          },
        };
      }
      const expiresMs = Date.parse(action.expiresAt);
      if (!Number.isFinite(expiresMs) || expiresMs <= action.nowMs) {
        return {
          ...state,
          session: {
            status: "expired",
            reason: "Server issued an already-expired session token.",
          },
        };
      }
      return {
        ...state,
        session: {
          status: "verified",
          token: action.token,
          walletAddress: state.address,
          expiresAt: new Date(expiresMs).toISOString(),
        },
        lastError: null,
        notice: null,
      };
    }

    case "SESSION_VERIFY_CANCELLED":
      return {
        ...state,
        session: { status: "none" },
        lastError: null,
        notice: action.message,
      };

    case "SESSION_VERIFY_FAILED":
      if (state.status !== "connected" || !state.address) {
        return {
          ...state,
          session: { status: "none" },
          lastError: action.error,
        };
      }
      return {
        ...state,
        session:
          action.error.code === "session_expired" ||
          action.error.code === "challenge_expired"
            ? { status: "expired", reason: action.error.message }
            : { status: "error", reason: action.error.message },
        lastError: action.error,
      };

    case "SESSION_EXPIRED":
      return {
        ...state,
        session: { status: "expired", reason: action.reason },
        lastError: action.clearLastError ? null : state.lastError,
      };

    case "CLEAR_MESSAGES":
      return {
        ...state,
        lastError: null,
        notice: null,
        disconnectNotice: null,
      };

    case "USER_DISCONNECT":
      return {
        ...initialWalletState,
        status: "disconnected",
        disconnectNotice: action.notice,
        manuallyDisconnected: true,
      };

    default:
      return state;
  }
}
