import { describe, expect, it } from "vitest";
import {
  initialWalletState,
  walletReducer,
  type WalletAction,
} from "../lib/wallet/state";
import {
  PUBLIC_NETWORK_PASSPHRASE,
  TESTNET_NETWORK_PASSPHRASE,
  describeNetwork,
} from "../lib/wallet/constants";
import type { WalletState } from "../lib/wallet/types";

const ADDR_A = "G" + "A".repeat(55);
const ADDR_B = "G" + "B".repeat(55);

const TESTNET = describeNetwork("TESTNET", TESTNET_NETWORK_PASSPHRASE);
const PUBLIC = describeNetwork("PUBLIC", PUBLIC_NETWORK_PASSPHRASE);

function connectedState(address = ADDR_A): WalletState {
  return reduceAll(initialWalletState, [
    { type: "INIT_RESULT", installed: true },
    { type: "CONNECT_START" },
    { type: "CONNECT_SUCCESS", address, network: TESTNET },
  ]);
}

function reduceAll(state: WalletState, actions: WalletAction[]): WalletState {
  return actions.reduce(walletReducer, state);
}

describe("walletReducer", () => {
  it("starts initializing and resolves install detection", () => {
    expect(initialWalletState.status).toBe("initializing");
    expect(initialWalletState.session.status).toBe("none");
    expect(
      walletReducer(initialWalletState, {
        type: "INIT_RESULT",
        installed: false,
      }).status,
    ).toBe("not_installed");
    expect(
      walletReducer(initialWalletState, {
        type: "INIT_RESULT",
        installed: true,
      }).status,
    ).toBe("disconnected");
  });

  it("handles connect cancellation without pretending to connect", () => {
    const connecting = walletReducer(
      walletReducer(initialWalletState, {
        type: "INIT_RESULT",
        installed: true,
      }),
      { type: "CONNECT_START" },
    );
    expect(connecting.status).toBe("connecting");

    const cancelled = walletReducer(connecting, {
      type: "CONNECT_CANCELLED",
      error: { code: "user_rejected", message: "User declined access" },
    });
    expect(cancelled.status).toBe("disconnected");
    expect(cancelled.address).toBeNull();
    expect(cancelled.session.status).toBe("none");
    expect(cancelled.notice).toMatch(/cancelled/i);
  });

  it("keeps connected without token when message signing is cancelled", () => {
    const next = walletReducer(connectedState(), {
      type: "SESSION_VERIFY_START",
    });
    expect(next.session.status).toBe("verifying");

    const cancelled = walletReducer(next, {
      type: "SESSION_VERIFY_CANCELLED",
      message:
        "Signature cancelled in Freighter. Wallet remains connected; click Verify wallet to try again.",
    });
    expect(cancelled.status).toBe("connected");
    expect(cancelled.address).toBe(ADDR_A);
    expect(cancelled.session.status).toBe("none");
    expect(cancelled.lastError).toBeNull();
    expect(cancelled.notice).toMatch(/Signature cancelled/);
    expect("token" in cancelled.session).toBe(false);
  });

  it("only stores a verified session on Testnet with a non-expired token", () => {
    const verifying = walletReducer(connectedState(), {
      type: "SESSION_VERIFY_START",
    });
    const nowMs = 1_800_000_000_000;
    const verified = walletReducer(verifying, {
      type: "SESSION_VERIFY_SUCCESS",
      token: "jwt-token-a",
      expiresAt: new Date(nowMs + 900_000).toISOString(),
      nowMs,
    });
    expect(verified.session.status).toBe("verified");
    if (verified.session.status === "verified") {
      expect(verified.session.token).toBe("jwt-token-a");
      expect(verified.session.walletAddress).toBe(ADDR_A);
    }

    const alreadyExpired = walletReducer(verifying, {
      type: "SESSION_VERIFY_SUCCESS",
      token: "expired-jwt",
      expiresAt: new Date(nowMs - 1000).toISOString(),
      nowMs,
    });
    expect(alreadyExpired.session.status).not.toBe("verified");

    const publicState: WalletState = {
      ...connectedState(),
      network: PUBLIC,
    };
    const blockedStart = walletReducer(publicState, {
      type: "SESSION_VERIFY_START",
    });
    expect(blockedStart.session.status).toBe("none");
    expect(blockedStart.lastError?.code).toBe("wrong_network");

    const blockedSuccess = walletReducer(publicState, {
      type: "SESSION_VERIFY_SUCCESS",
      token: "must-never-store",
      expiresAt: new Date(nowMs + 900_000).toISOString(),
      nowMs,
    });
    expect(blockedSuccess.session.status).toBe("none");
  });

  it("clears session on wrong network, account change, and expiry", () => {
    const nowMs = 1_800_000_000_000;
    const verified = walletReducer(
      walletReducer(connectedState(), { type: "SESSION_VERIFY_START" }),
      {
        type: "SESSION_VERIFY_SUCCESS",
        token: "wallet-a-jwt",
        expiresAt: new Date(nowMs + 900_000).toISOString(),
        nowMs,
      },
    );

    const wrongNet = walletReducer(verified, {
      type: "SYNC_WALLET",
      address: ADDR_A,
      network: PUBLIC,
      nowMs,
    });
    expect(wrongNet.status).toBe("connected");
    expect(wrongNet.session.status).toBe("none");
    expect(wrongNet.lastError?.code).toBe("wrong_network");

    const switchedAccount = walletReducer(verified, {
      type: "SYNC_WALLET",
      address: ADDR_B,
      network: TESTNET,
      nowMs,
    });
    expect(switchedAccount.address).toBe(ADDR_B);
    expect(switchedAccount.session.status).toBe("none");
    expect(switchedAccount.lastError?.code).toBe("account_mismatch");

    const expiredByTimer = walletReducer(verified, {
      type: "SESSION_EXPIRED",
      reason: "Wallet session expired. Verify again.",
      clearLastError: true,
    });
    expect(expiredByTimer.session.status).toBe("expired");
    expect("token" in expiredByTimer.session).toBe(false);

    const expiredBySync = walletReducer(verified, {
      type: "SYNC_WALLET",
      address: ADDR_A,
      network: TESTNET,
      nowMs: nowMs + 890_000,
    });
    expect(expiredBySync.session.status).toBe("expired");
  });

  it("disconnects locally and blocks background sync from auto-reconnecting", () => {
    const verified = walletReducer(
      walletReducer(connectedState(), { type: "SESSION_VERIFY_START" }),
      {
        type: "SESSION_VERIFY_SUCCESS",
        token: "jwt",
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
        nowMs: Date.now(),
      },
    );
    const disconnected = walletReducer(verified, {
      type: "USER_DISCONNECT",
      notice: "Local wallet session cleared.",
    });
    expect(disconnected.status).toBe("disconnected");
    expect(disconnected.address).toBeNull();
    expect(disconnected.session.status).toBe("none");
    expect(disconnected.manuallyDisconnected).toBe(true);
    expect(disconnected.disconnectNotice).toBe("Local wallet session cleared.");

    const afterWatcherTick = walletReducer(disconnected, {
      type: "SYNC_WALLET",
      address: ADDR_A,
      network: TESTNET,
      nowMs: Date.now(),
    });
    expect(afterWatcherTick.status).toBe("disconnected");
    expect(afterWatcherTick.address).toBeNull();

    const cleared = walletReducer(disconnected, { type: "CLEAR_MESSAGES" });
    expect(cleared.disconnectNotice).toBeNull();

    const reconnected = reduceAll(cleared, [
      { type: "CONNECT_START" },
      { type: "CONNECT_SUCCESS", address: ADDR_B, network: TESTNET },
    ]);
    expect(reconnected.status).toBe("connected");
    expect(reconnected.address).toBe(ADDR_B);
    expect(reconnected.manuallyDisconnected).toBe(false);
  });

  it("drops state on SESSION_VERIFY_FAILED and handles session_expired distinctly", () => {
    const connected = connectedState();
    const replayFail = walletReducer(connected, {
      type: "SESSION_VERIFY_FAILED",
      error: {
        code: "replay",
        message: "Challenge already used. Request a fresh challenge.",
      },
    });
    expect(replayFail.status).toBe("connected");
    expect(replayFail.session.status).toBe("error");
    expect("token" in replayFail.session).toBe(false);

    const expiredFail = walletReducer(connected, {
      type: "SESSION_VERIFY_FAILED",
      error: {
        code: "session_expired",
        message: "Session expired.",
      },
    });
    expect(expiredFail.session.status).toBe("expired");
  });
});
