"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from "react";
import { createFreighterWalletAdapter } from "@/lib/wallet/freighter";
import {
  signTransactionFlow,
  verifyWalletSessionFlow,
} from "@/lib/wallet/flows";
import { getSessionExpiryDelayMs } from "@/lib/wallet/helpers";
import {
  initialWalletState,
  walletReducer,
  type WalletAction,
} from "@/lib/wallet/state";
import {
  mapWalletError,
  walletErrorInfo,
  WalletError,
} from "@/lib/wallet/errors";
import type { WalletState } from "@/lib/wallet/types";

interface WalletContextValue {
  state: WalletState;
  connect: () => Promise<void>;
  verifySession: () => Promise<void>;
  disconnect: () => Promise<void>;
  refreshWallet: () => Promise<void>;
  expireSession: (reason: string) => void;
  clearMessages: () => void;
  signTransactionWithWallet: (
    xdr: string,
  ) => Promise<{ signedTxXdr: string; signerAddress: string }>;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const adapter = useMemo(() => createFreighterWalletAdapter(), []);
  const [state, dispatch] = useReducer(walletReducer, initialWalletState);

  const stateRef = useRef(state);
  const verifyInFlightRef = useRef(false);
  const connectInFlightRef = useRef(false);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const send = useCallback((action: WalletAction) => {
    stateRef.current = walletReducer(stateRef.current, action);
    dispatch(action);
  }, []);

  const runVerification = useCallback(
    async (targetAddress: string) => {
      if (verifyInFlightRef.current) return;
      verifyInFlightRef.current = true;
      send({ type: "SESSION_VERIFY_START" });
      try {
        const result = await verifyWalletSessionFlow({
          adapter,
          expectedAddress: targetAddress,
        });
        const latest = stateRef.current;
        if (
          latest.status !== "connected" ||
          latest.address !== result.walletAddress ||
          latest.network?.isTestnet !== true
        ) {
          send({
            type: "SESSION_EXPIRED",
            reason:
              "Wallet or network changed while verifying; discarded session token.",
          });
          return;
        }
        send({
          type: "SESSION_VERIFY_SUCCESS",
          token: result.token,
          expiresAt: result.expiresAt,
          nowMs: Date.now(),
        });
      } catch (err) {
        const mapped = mapWalletError(err);
        if (mapped.code === "user_rejected") {
          send({
            type: "SESSION_VERIFY_CANCELLED",
            message:
              "Signature cancelled. Your wallet is still connected, but private Supabase rows stay locked until you verify ownership.",
          });
        } else {
          send({
            type: "SESSION_VERIFY_FAILED",
            error: { code: mapped.code, message: mapped.message },
          });
        }
      } finally {
        verifyInFlightRef.current = false;
      }
    },
    [adapter, send],
  );

  const verifySession = useCallback(async () => {
    const current = stateRef.current;
    if (
      current.status !== "connected" ||
      !current.address ||
      current.network?.isTestnet !== true
    ) {
      send({ type: "SESSION_VERIFY_START" });
      return;
    }
    await runVerification(current.address);
  }, [runVerification, send]);

  const connect = useCallback(async () => {
    if (connectInFlightRef.current) return;
    connectInFlightRef.current = true;
    send({ type: "CONNECT_START" });
    try {
      const installed = await adapter.detect();
      if (!installed) {
        send({
          type: "CONNECT_FAILED",
          error: {
            code: "wallet_not_installed",
            message:
              "Freighter was not detected in this page. Install Freighter or reload this tab if you just installed it.",
          },
        });
        return;
      }

      const result = await adapter.connect();
      send({
        type: "CONNECT_SUCCESS",
        address: result.address,
        network: result.network,
      });

      if (result.network?.isTestnet) {
        await runVerification(result.address);
      }
    } catch (err) {
      const info = walletErrorInfo(err);
      if (info.code === "user_rejected") {
        send({ type: "CONNECT_CANCELLED", error: info });
      } else {
        send({ type: "CONNECT_FAILED", error: info });
      }
    } finally {
      connectInFlightRef.current = false;
    }
  }, [adapter, runVerification, send]);

  const disconnect = useCallback(async () => {
    send({
      type: "USER_DISCONNECT",
      notice: "Signing out of CrowdSignal and clearing your session token…",
    });
    const result = await adapter.disconnect();
    send({
      type: "USER_DISCONNECT",
      notice: result.walletDisconnectConfirmed
        ? "Disconnected from your wallet. Your CrowdSignal session token was cleared from memory."
        : "Signed out of CrowdSignal and cleared your session token. This wallet extension did not confirm a site-level disconnect — you can also remove CrowdSignal in Freighter's allowed-apps settings.",
    });
  }, [adapter, send]);

  const refreshWallet = useCallback(async () => {
    const current = stateRef.current;
    const snap = await adapter.readSnapshot().catch(() => ({
      allowed: false,
      address: null,
      network: current.network,
    }));
    if (stateRef.current.manuallyDisconnected) return;
    send({
      type: "SYNC_WALLET",
      address: snap.allowed ? snap.address : null,
      network: snap.network,
      nowMs: Date.now(),
    });
  }, [adapter, send]);

  const expireSession = useCallback(
    (reason: string) => {
      send({ type: "SESSION_EXPIRED", reason });
    },
    [send],
  );

  const clearMessages = useCallback(() => {
    send({ type: "CLEAR_MESSAGES" });
  }, [send]);

  const signTransactionWithWallet = useCallback(
    async (xdr: string) => {
      const current = stateRef.current;
      if (
        current.status !== "connected" ||
        !current.address ||
        current.network?.isTestnet !== true
      ) {
        throw new WalletError(
          "wrong_network",
          "Connect Freighter on Stellar Testnet before requesting transaction signatures.",
        );
      }
      return signTransactionFlow({
        adapter,
        xdr,
        address: current.address,
      });
    },
    [adapter],
  );

  useEffect(() => {
    let active = true;
    let stopWatch: (() => void) | null = null;

    const runSnapshotSync = () => {
      adapter
        .readSnapshot()
        .then((snap) => {
          if (!active) return;
          send({
            type: "SYNC_WALLET",
            address: snap.allowed ? snap.address : null,
            network: snap.network,
            nowMs: Date.now(),
          });
        })
        .catch(() => {
          // Keep current state on transient wallet read failures; next focus or poll retries.
        });
    };

    adapter
      .detect()
      .then((installed) => {
        if (!active) return;
        send({ type: "INIT_RESULT", installed });
        if (installed) {
          runSnapshotSync();
        }
        stopWatch = adapter.watch(() => {
          if (!active) return;
          runSnapshotSync();
        });
      })
      .catch(() => {
        if (!active) return;
        send({ type: "INIT_RESULT", installed: false });
      });

    const handleFocus = () => {
      if (stateRef.current.manuallyDisconnected) return;
      adapter.detect().then((installed) => {
        if (!active) return;
        if (!installed && stateRef.current.status !== "connected") {
          send({ type: "INIT_RESULT", installed: false });
        }
        if (installed) runSnapshotSync();
      });
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") handleFocus();
    };

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      active = false;
      if (stopWatch) stopWatch();
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [adapter, send]);

  useEffect(() => {
    if (state.session.status !== "verified") return;
    const delay = getSessionExpiryDelayMs(state.session.expiresAt);
    const timer = setTimeout(() => {
      send({
        type: "SESSION_EXPIRED",
        reason:
          "Your wallet session expired. Verify your wallet to sign a fresh challenge.",
      });
    }, delay);
    return () => clearTimeout(timer);
  }, [state.session, send]);

  const value = useMemo<WalletContextValue>(
    () => ({
      state,
      connect,
      verifySession,
      disconnect,
      refreshWallet,
      expireSession,
      clearMessages,
      signTransactionWithWallet,
    }),
    [
      state,
      connect,
      verifySession,
      disconnect,
      refreshWallet,
      expireSession,
      clearMessages,
      signTransactionWithWallet,
    ],
  );

  return (
    <WalletContext.Provider value={value}>{children}</WalletContext.Provider>
  );
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside WalletProvider");
  return ctx;
}
