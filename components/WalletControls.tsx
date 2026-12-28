"use client";

import Link from "next/link";
import { useWallet } from "./WalletProvider";
import { CopyButton } from "./CopyButton";
import { shortenAddress } from "@/lib/format";
import { FREIGHTER_INSTALL_URL } from "@/lib/wallet/constants";

export function WalletControls() {
  const { state, connect, verifySession, disconnect } = useWallet();

  if (state.status === "initializing") {
    return (
      <div className="flex items-center gap-2" aria-busy="true">
        <span className="border-border text-muted rounded-md border px-3 py-1.5 text-xs font-medium">
          Checking wallet…
        </span>
      </div>
    );
  }

  if (state.status === "not_installed") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted text-xs" data-testid="wallet-status">
          Freighter not detected
        </span>
        <a
          href={FREIGHTER_INSTALL_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="border-border bg-background text-foreground hover:border-accent rounded-md border px-3 py-1.5 text-xs font-medium"
          title="Install the official Freighter extension (opens Chrome Web Store in a new tab). Reload this page after installing."
        >
          Install Freighter
        </a>
      </div>
    );
  }

  if (state.status === "disconnected" || state.status === "connecting") {
    const connecting = state.status === "connecting";
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted text-xs" data-testid="wallet-status">
          {connecting ? "Connecting…" : "Wallet disconnected"}
        </span>
        <button
          type="button"
          disabled={connecting}
          onClick={() => void connect()}
          className="bg-accent hover:bg-accent-strong rounded-md px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
        >
          {connecting ? "Connecting…" : "Connect Freighter"}
        </button>
      </div>
    );
  }

  const networkLabel = state.network?.label ?? "Unknown network";
  const isTestnet = state.network?.isTestnet === true;
  const session = state.session;
  const canVerify = isTestnet && session.status !== "verifying";

  return (
    <div
      className="flex flex-wrap items-center gap-2"
      data-testid="wallet-connected-controls"
    >
      <span
        className={`rounded border px-2 py-1 text-[11px] font-semibold ${
          isTestnet
            ? "border-teal-700/40 bg-teal-500/10 text-teal-900 dark:text-teal-200"
            : "border-red-700/40 bg-red-500/10 text-red-800 dark:text-red-200"
        }`}
        title={
          state.network?.networkPassphrase || "Network passphrase unavailable"
        }
        data-testid="wallet-network-badge"
      >
        {networkLabel}
      </span>

      {state.address && (
        <span className="inline-flex items-center gap-1">
          <Link
            href="/dashboard"
            className="text-foreground font-mono text-xs font-medium underline-offset-2 hover:underline"
            title={`Connected wallet: ${state.address}`}
            data-testid="wallet-address"
          >
            {shortenAddress(state.address)}
          </Link>
          <CopyButton value={state.address} label="Copy" />
        </span>
      )}

      {session.status === "verified" ? (
        <span
          className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
          data-testid="wallet-session-badge"
        >
          Signed in
        </span>
      ) : session.status === "verifying" ? (
        <span className="text-muted text-[11px]" aria-busy="true">
          Verifying…
        </span>
      ) : (
        <button
          type="button"
          disabled={!canVerify}
          onClick={() => void verifySession()}
          className="border-border text-foreground hover:border-accent rounded-md border px-2.5 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50"
          title={
            isTestnet
              ? "Sign a free ownership challenge to unlock RLS-protected Supabase reads"
              : "Switch Freighter to Stellar Testnet to verify wallet ownership"
          }
        >
          {session.status === "expired" ? "Renew session" : "Verify wallet"}
        </button>
      )}

      <button
        type="button"
        onClick={() => void disconnect()}
        className="border-border text-muted hover:text-foreground rounded-md border px-2.5 py-1.5 text-xs font-medium"
      >
        Disconnect
      </button>
    </div>
  );
}
