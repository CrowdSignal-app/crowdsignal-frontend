"use client";

import { useWallet } from "./WalletProvider";

export function WalletBanner() {
  const { state, verifySession, clearMessages, refreshWallet, disconnect } =
    useWallet();

  const wrongNetwork =
    state.status === "connected" &&
    (!state.network || state.network.isTestnet !== true);

  const showError =
    state.lastError !== null &&
    (state.lastError.code !== "wrong_network" || !wrongNetwork);
  const showSessionExpired =
    state.status === "connected" && state.session.status === "expired";
  const canRetryVerify =
    state.status === "connected" && state.network?.isTestnet === true;

  const hasBanner =
    wrongNetwork ||
    showError ||
    Boolean(state.notice) ||
    Boolean(state.disconnectNotice) ||
    showSessionExpired;

  if (!hasBanner) return null;

  return (
    <div
      className="mx-auto w-full max-w-6xl space-y-2 px-4 pt-3"
      data-testid="wallet-banners"
    >
      {wrongNetwork && (
        <div
          role="alert"
          className="rounded-xl border border-red-700/40 bg-red-500/10 px-4 py-3 text-sm"
          data-testid="wrong-network-banner"
        >
          <p className="font-semibold text-red-900 dark:text-red-200">
            Wrong network: {state.network?.label ?? "Unknown"} — Stellar Testnet
            required
          </p>
          <p className="text-muted mt-1 text-xs">
            Open Freighter and switch its network to <strong>Test Net</strong>.
            Chain actions and wallet-authenticated Supabase sessions are blocked
            until Testnet is active. Any previous session token has been
            discarded.
          </p>
          <div className="mt-2 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void refreshWallet()}
              className="text-accent text-xs font-semibold hover:underline"
            >
              Re-check wallet network
            </button>
            <button
              type="button"
              onClick={() => void disconnect()}
              className="text-muted hover:text-foreground text-xs font-medium hover:underline"
            >
              Disconnect wallet
            </button>
          </div>
        </div>
      )}

      {showError && state.lastError && (
        <div
          role="alert"
          className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-700/40 bg-amber-500/10 px-4 py-3 text-sm"
          data-testid="wallet-error-banner"
        >
          <div>
            <p className="font-semibold text-amber-900 dark:text-amber-200">
              Wallet notice ({state.lastError.code})
            </p>
            <p className="text-muted mt-1 text-xs">{state.lastError.message}</p>
          </div>
          <div className="flex items-center gap-3">
            {state.lastError.code === "session_expired" && canRetryVerify && (
              <button
                type="button"
                onClick={() => void verifySession()}
                className="text-accent text-xs font-semibold hover:underline"
              >
                Verify wallet again
              </button>
            )}
            <button
              type="button"
              onClick={clearMessages}
              className="text-muted hover:text-foreground text-xs font-medium"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {showSessionExpired && state.session.status === "expired" && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-700/40 bg-sky-500/10 px-4 py-3 text-xs"
          data-testid="session-expired-banner"
        >
          <span className="text-foreground">{state.session.reason}</span>
          {canRetryVerify && (
            <button
              type="button"
              onClick={() => void verifySession()}
              className="bg-accent hover:bg-accent-strong rounded-md px-3 py-1.5 font-semibold text-white"
            >
              Verify wallet to renew
            </button>
          )}
        </div>
      )}

      {state.notice && !wrongNetwork && (
        <div
          role="status"
          className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-sky-700/30 bg-sky-500/5 px-4 py-3 text-xs"
          data-testid="wallet-info-banner"
        >
          <span className="text-foreground">{state.notice}</span>
          <div className="flex items-center gap-3">
            {canRetryVerify && state.session.status === "none" && (
              <button
                type="button"
                onClick={() => void verifySession()}
                className="text-accent font-semibold hover:underline"
              >
                Verify wallet
              </button>
            )}
            <button
              type="button"
              onClick={clearMessages}
              className="text-muted hover:text-foreground font-medium"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {state.disconnectNotice && state.status === "disconnected" && (
        <div
          role="status"
          className="border-border bg-surface flex flex-wrap items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs"
          data-testid="wallet-disconnect-notice"
        >
          <span className="text-muted">{state.disconnectNotice}</span>
          <button
            type="button"
            onClick={clearMessages}
            className="text-muted hover:text-foreground font-medium"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
