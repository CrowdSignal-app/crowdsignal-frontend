"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CopyButton } from "@/components/CopyButton";
import { useWallet } from "@/components/WalletProvider";
import { formatDateTime } from "@/lib/format";
import { txExplorerUrl } from "@/lib/funding/shared";
import {
  runSettlementFlow,
  syncSettlementStatus,
  type SettlementProgressStage,
} from "@/lib/settlement/client";
import {
  SettlementError,
  SETTLEMENT_SYNC_MAX_POLLS,
  SETTLEMENT_SYNC_POLL_INTERVAL_MS,
  type SettlementSyncResult,
} from "@/lib/settlement/shared";
import type { RequestStatus } from "@/lib/types";

interface SettlementControlsProps {
  action: "PAYOUT" | "REFUND";
  requestId: string;
  token: string;
  sessionWallet: string;
  status: RequestStatus;
  expiresAt: string;
  submissionId?: string | null;
  initialPayoutTxHash?: string | null;
  initialRefundTxHash?: string | null;
  expireSession: (reason: string) => void;
  onSettled?: (result: SettlementSyncResult) => void;
}

const STAGE_LABELS: Record<SettlementProgressStage, string> = {
  preparing: "Preparing and verifying settlement transaction…",
  signing: "Waiting for wallet signature in Freighter…",
  broadcasting: "Broadcasting signed transaction to Stellar Testnet…",
  syncing: "Confirming on-chain settlement and updating Supabase…",
};

export function SettlementControls({
  action,
  requestId,
  token,
  sessionWallet,
  status,
  expiresAt,
  submissionId = null,
  initialPayoutTxHash = null,
  initialRefundTxHash = null,
  expireSession,
  onSettled,
}: SettlementControlsProps) {
  const { signTransactionWithWallet } = useWallet();
  const [result, setResult] = useState<SettlementSyncResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<SettlementProgressStage | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [expired, setExpired] = useState(
    () => Date.parse(expiresAt) <= Date.now(),
  );
  const inFlightRef = useRef(false);
  const onSettledRef = useRef(onSettled);
  const expireSessionRef = useRef(expireSession);

  useEffect(() => {
    onSettledRef.current = onSettled;
    expireSessionRef.current = expireSession;
  }, [onSettled, expireSession]);

  useEffect(() => {
    const delay = Date.parse(expiresAt) - Date.now();
    if (!Number.isFinite(delay) || delay <= 0) return;
    const timer = setTimeout(() => setExpired(true), delay);
    return () => clearTimeout(timer);
  }, [expiresAt]);

  const currentStatus = result?.request.status ?? status;
  const payoutTxHash =
    result?.request.payout_tx_hash ?? initialPayoutTxHash ?? null;
  const refundTxHash =
    result?.request.refund_tx_hash ?? initialRefundTxHash ?? null;
  const confirmedTxHash = result?.confirmedTxHash ?? null;
  const pendingStatus =
    action === "PAYOUT" ? "PAYOUT_PENDING" : "REFUND_PENDING";
  const terminalStatus = action === "PAYOUT" ? "PAID" : "REFUNDED";
  const failedStatus = action === "PAYOUT" ? "PAYOUT_FAILED" : "REFUND_FAILED";
  const isTerminal = currentStatus === terminalStatus;
  const hasConfirmedHash = Boolean(
    result?.confirmedTxHash ??
    (action === "PAYOUT" ? payoutTxHash : refundTxHash),
  );
  const canStart =
    !busy &&
    (action === "PAYOUT"
      ? currentStatus === "OPEN" && Boolean(submissionId)
      : (currentStatus === "EXPIRED" || currentStatus === failedStatus) &&
        expired);
  const canSync =
    !busy &&
    (currentStatus === pendingStatus ||
      currentStatus === "RECONCILIATION_REQUIRED" ||
      currentStatus === failedStatus);

  useEffect(() => {
    if (currentStatus !== pendingStatus) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = async (attempt: number) => {
      try {
        const res = await syncSettlementStatus(
          { token, requestId, action },
          { fetchFn: fetch },
        );
        if (cancelled) return;
        setResult(res);
        setErrorMessage(null);
        if (res.outcome !== "pending") {
          onSettledRef.current?.(res);
          return;
        }
      } catch (err) {
        if (cancelled) return;
        if (
          err instanceof SettlementError &&
          (err.status === 401 || err.code === "session_expired")
        ) {
          expireSessionRef.current(
            "Your wallet session expired. Verify your wallet to continue settlement.",
          );
        }
        if (cancelled) return;
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Settlement could not be completed.",
        );
        return;
      }
      if (!cancelled && attempt + 1 < SETTLEMENT_SYNC_MAX_POLLS) {
        timer = setTimeout(() => {
          void tick(attempt + 1);
        }, SETTLEMENT_SYNC_POLL_INTERVAL_MS);
      }
    };

    timer = setTimeout(() => {
      void tick(0);
    }, 800);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [token, requestId, action, currentStatus, pendingStatus]);

  function handleError(err: unknown) {
    if (
      err instanceof SettlementError &&
      (err.status === 401 || err.code === "session_expired")
    ) {
      expireSession(
        "Your wallet session expired. Verify your wallet to continue settlement.",
      );
    }
    setErrorMessage(
      err instanceof Error ? err.message : "Settlement could not be completed.",
    );
  }

  async function handleSettle() {
    if (inFlightRef.current || !canStart) return;
    inFlightRef.current = true;
    setBusy(true);
    setErrorMessage(null);
    setStage("preparing");
    try {
      const res = await runSettlementFlow(
        {
          token,
          sessionWallet,
          requestId,
          action,
          ...(action === "PAYOUT" && submissionId ? { submissionId } : {}),
        },
        {
          signTransaction: signTransactionWithWallet,
          fetchFn: fetch,
          onProgress: (next) => setStage(next),
        },
      );
      setResult(res);
      if (res.outcome !== "pending") {
        onSettledRef.current?.(res);
      } else {
        setStage("syncing");
        let pending = true;
        for (
          let attempt = 0;
          attempt < SETTLEMENT_SYNC_MAX_POLLS && pending;
          attempt += 1
        ) {
          await new Promise((resolve) =>
            setTimeout(resolve, SETTLEMENT_SYNC_POLL_INTERVAL_MS),
          );
          const synced = await syncSettlementStatus(
            { token, requestId, action },
            { fetchFn: fetch },
          );
          setResult(synced);
          pending = synced.outcome === "pending";
          if (!pending) {
            onSettledRef.current?.(synced);
          }
        }
      }
    } catch (err) {
      handleError(err);
    } finally {
      inFlightRef.current = false;
      setBusy(false);
      setStage(null);
    }
  }

  async function handleSync() {
    if (inFlightRef.current || !canSync) return;
    inFlightRef.current = true;
    setBusy(true);
    setErrorMessage(null);
    setStage("syncing");
    try {
      const res = await syncSettlementStatus(
        { token, requestId, action },
        { fetchFn: fetch },
      );
      setResult(res);
      if (res.outcome !== "pending") {
        onSettledRef.current?.(res);
      }
    } catch (err) {
      handleError(err);
    } finally {
      inFlightRef.current = false;
      setBusy(false);
      setStage(null);
    }
  }

  const explorerUrl = txExplorerUrl(confirmedTxHash);
  const message = result?.message;

  return (
    <div
      className="border-border bg-background/60 space-y-3 rounded-lg border p-4 text-sm"
      data-testid="settlement-controls"
      data-settlement-action={action}
      data-settlement-status={currentStatus}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-foreground text-xs font-semibold">
          {action === "PAYOUT" ? "On-chain payout" : "Expired refund"}
        </span>
        {isTerminal && hasConfirmedHash && (
          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            Confirmed on Stellar Testnet
          </span>
        )}
      </div>

      {message && (
        <p
          role="status"
          aria-live="polite"
          className="text-muted text-xs leading-relaxed"
          data-testid="settlement-message"
        >
          {message}
          {result?.confirmedLedger
            ? ` Confirmed at ledger ${result.confirmedLedger}.`
            : ""}
        </p>
      )}

      {stage && (
        <p
          role="status"
          className="text-accent text-xs font-semibold"
          data-testid="settlement-progress"
        >
          {STAGE_LABELS[stage]}
        </p>
      )}

      {errorMessage && (
        <p
          role="alert"
          className="rounded-md border border-red-700/40 bg-red-500/10 p-2.5 text-xs text-red-800 dark:text-red-200"
          data-testid="settlement-error"
        >
          {errorMessage}
        </p>
      )}

      {confirmedTxHash && (
        <div className="border-border rounded-md border p-3 text-xs">
          <p className="text-muted font-medium">
            Confirmed {action === "PAYOUT" ? "payout" : "refund"} transaction
            hash
          </p>
          <p className="text-foreground mt-0.5 flex flex-wrap items-center gap-2 font-mono break-all">
            <span data-testid="settlement-confirmed-tx-hash">
              {confirmedTxHash}
            </span>
            <CopyButton
              value={confirmedTxHash}
              label={`Copy ${action.toLowerCase()} tx hash`}
            />
          </p>
          {explorerUrl && (
            <a
              href={explorerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent mt-1 inline-block font-semibold hover:underline"
            >
              View settlement tx on Stellar Expert (new tab) ↗
            </a>
          )}
        </div>
      )}

      {isTerminal && (
        <Link
          href={`/receipts/${requestId}`}
          className="text-accent inline-block text-xs font-semibold hover:underline"
        >
          View confirmed receipt →
        </Link>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {canStart && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSettle()}
            data-testid="settlement-primary-button"
            className="bg-accent hover:bg-accent-strong rounded-md px-4 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy
              ? "Working…"
              : action === "PAYOUT"
                ? "Approve payout on-chain"
                : "Refund expired escrow"}
          </button>
        )}
        {canSync && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSync()}
            data-testid="settlement-sync-button"
            className="border-border text-foreground hover:bg-surface rounded-md border px-3 py-2 text-xs font-semibold disabled:opacity-60"
          >
            {busy ? "Syncing…" : "Sync settlement status"}
          </button>
        )}
      </div>

      {!canStart &&
        !canSync &&
        !isTerminal &&
        action === "PAYOUT" &&
        currentStatus === "OPEN" && (
          <p className="text-muted text-xs">
            Review submissions and select one contributor before authorizing
            payout. The exact reward is read from chain and server state.
          </p>
        )}
      {!canStart &&
        !canSync &&
        !isTerminal &&
        action === "REFUND" &&
        !expired && (
          <p className="text-muted text-xs">
            Refunds unlock only after the on-chain expiry passes. Last synced{" "}
            {result?.request.last_synced_at
              ? formatDateTime(result.request.last_synced_at)
              : "not yet"}
            .
          </p>
        )}
    </div>
  );
}
