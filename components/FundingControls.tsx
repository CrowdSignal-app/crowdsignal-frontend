"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useWallet } from "@/components/WalletProvider";
import { SettlementControls } from "@/components/SettlementControls";
import { SourceBadge } from "@/components/SourceBadge";
import { StatusBadge } from "@/components/StatusBadge";
import { FundingStatusLinks } from "@/components/FundingStatusLinks";
import { shortenAddress, formatDateTime, formatStroops } from "@/lib/format";
import {
  runFundingFlow,
  syncRequestFunding,
  type FundingProgressStage,
} from "@/lib/funding/client";
import {
  FundingError,
  SYNC_MAX_POLLS,
  SYNC_POLL_INTERVAL_MS,
  type FundingDraftInput,
  type FundingSyncResult,
} from "@/lib/funding/shared";
import type { SettlementSyncResult } from "@/lib/settlement/shared";
import { FREIGHTER_INSTALL_URL } from "@/lib/wallet/constants";
import { mapWalletError } from "@/lib/wallet/errors";
import { PUBLIC_REQUEST_STATUSES, type RequestStatus } from "@/lib/types";

interface FundingControlsProps {
  mode: "draft" | "request";
  draft?: FundingDraftInput;
  requestId?: string;
  initialStatus?: RequestStatus;
  initialContractId?: string | null;
  initialChainRequestId?: string | null;
  initialFundingTxHash?: string | null;
  initialPayoutTxHash?: string | null;
  initialRefundTxHash?: string | null;
  initialExpiresAt?: string | null;
  initialLastSyncedAt?: string | null;
  autoReconcileOnMount?: boolean;
  onFinished?: (result: FundingSyncResult) => void;
  onSettlementFinished?: (result: SettlementSyncResult) => void;
}

const STAGE_LABELS: Record<FundingProgressStage, string> = {
  preparing: "Preparing transaction on server…",
  signing: "Waiting for wallet signature in Freighter…",
  broadcasting: "Broadcasting signed transaction to Stellar Testnet…",
  syncing: "Confirming on-chain and updating Supabase…",
};

const NON_FUNDABLE_STATUSES: ReadonlySet<RequestStatus> =
  new Set<RequestStatus>([
    "PAID",
    "PAYOUT_PENDING",
    "REFUNDED",
    "REFUND_PENDING",
  ]);

export function FundingControls({
  mode,
  draft,
  requestId,
  initialStatus,
  initialContractId = null,
  initialChainRequestId = null,
  initialFundingTxHash = null,
  initialPayoutTxHash = null,
  initialRefundTxHash = null,
  initialExpiresAt = null,
  initialLastSyncedAt = null,
  autoReconcileOnMount = true,
  onFinished,
  onSettlementFinished,
}: FundingControlsProps) {
  const {
    state,
    connect,
    verifySession,
    signTransactionWithWallet,
    expireSession,
  } = useWallet();
  const sessionToken =
    state.session.status === "verified" ? state.session.token : null;
  const isTestnet = state.network?.isTestnet === true;
  const sessionWallet =
    state.session.status === "verified" ? state.session.walletAddress : null;

  const [trackedRequestId, setTrackedRequestId] = useState<string | null>(
    requestId ?? null,
  );
  const [result, setResult] = useState<FundingSyncResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [progressStage, setProgressStage] =
    useState<FundingProgressStage | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const inFlightRef = useRef(false);
  const pollGenRef = useRef(0);
  const onFinishedRef = useRef(onFinished);
  const onSettlementFinishedRef = useRef(onSettlementFinished);

  useEffect(() => {
    onFinishedRef.current = onFinished;
    onSettlementFinishedRef.current = onSettlementFinished;
  }, [onFinished, onSettlementFinished]);

  const currentStatus: RequestStatus | null =
    result?.request.status ?? initialStatus ?? null;
  const fundingTxHash =
    result?.request.funding_tx_hash ?? initialFundingTxHash ?? null;
  const contractId = result?.request.contract_id ?? initialContractId ?? null;
  const chainRequestId =
    result?.request.chain_request_id ?? initialChainRequestId ?? null;
  const lastSyncedAt =
    result?.request.last_synced_at ?? initialLastSyncedAt ?? null;
  const candidateSubmittedTxHash = result?.submittedTxHash ?? null;
  const isConfirmedEscrow =
    (currentStatus === "OPEN" || currentStatus === "EXPIRED") &&
    Boolean(fundingTxHash);
  const canRetryFunding =
    currentStatus === "DRAFT" ||
    currentStatus === "FUNDING_FAILED" ||
    currentStatus === "FUNDING_PENDING" ||
    !currentStatus;

  useEffect(() => {
    pollGenRef.current += 1;
    if (
      mode !== "request" ||
      !autoReconcileOnMount ||
      initialStatus !== "FUNDING_PENDING" ||
      !sessionToken ||
      !requestId
    ) {
      return;
    }
    const gen = pollGenRef.current;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const tick = async (attempt: number) => {
      if (cancelled || pollGenRef.current !== gen) return;
      try {
        const res = await syncRequestFunding(
          { token: sessionToken, requestId },
          { fetchFn: fetch },
        );
        if (cancelled || pollGenRef.current !== gen) return;
        setResult(res);
        setErrorMessage(null);
        if (
          res.outcome !== "pending" &&
          res.request.status !== "FUNDING_PENDING"
        ) {
          onFinishedRef.current?.(res);
          return;
        }
      } catch (err) {
        if (cancelled || pollGenRef.current !== gen) return;
        if (err instanceof FundingError && err.status === 401) {
          setErrorMessage(err.message);
          return;
        }
      }
      if (attempt + 1 < SYNC_MAX_POLLS) {
        timer = setTimeout(() => {
          void tick(attempt + 1);
        }, SYNC_POLL_INTERVAL_MS);
      }
    };

    timer = setTimeout(() => {
      void tick(0);
    }, 800);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      pollGenRef.current += 1;
    };
  }, [mode, autoReconcileOnMount, initialStatus, sessionToken, requestId]);

  async function continuePendingPolling(id: string, token: string) {
    const gen = ++pollGenRef.current;
    for (let attempt = 0; attempt < SYNC_MAX_POLLS; attempt++) {
      if (pollGenRef.current !== gen) return;
      try {
        const res = await syncRequestFunding(
          { token, requestId: id },
          { fetchFn: fetch },
        );
        if (pollGenRef.current !== gen) return;
        setResult(res);
        if (
          res.outcome !== "pending" &&
          res.request.status !== "FUNDING_PENDING"
        ) {
          onFinishedRef.current?.(res);
          return;
        }
      } catch (err) {
        if (pollGenRef.current !== gen) return;
        if (err instanceof FundingError && err.status === 401) {
          setErrorMessage(err.message);
          return;
        }
      }
      await new Promise((resolve) =>
        setTimeout(resolve, SYNC_POLL_INTERVAL_MS),
      );
    }
  }

  async function handlePrimary() {
    if (inFlightRef.current || !sessionToken || !sessionWallet) return;
    inFlightRef.current = true;
    pollGenRef.current += 1;
    setBusy(true);
    setErrorMessage(null);
    setProgressStage("preparing");
    try {
      const activeRequestId = requestId ?? trackedRequestId;
      const res = await runFundingFlow(
        {
          token: sessionToken,
          sessionWallet,
          ...(activeRequestId ? { requestId: activeRequestId } : {}),
          ...(draft && !activeRequestId ? { draft } : {}),
        },
        {
          signTransaction: signTransactionWithWallet,
          fetchFn: fetch,
          onProgress: (stage) => setProgressStage(stage),
        },
      );
      setResult(res);
      setTrackedRequestId(res.request.id);
      if (
        res.outcome === "confirmed" ||
        res.outcome === "failed" ||
        res.outcome === "reconciliation_required" ||
        res.outcome === "ready_to_sign" ||
        res.outcome === "cancelled"
      ) {
        onFinishedRef.current?.(res);
      }
      if (
        res.outcome === "pending" &&
        (res.request.status === "FUNDING_PENDING" ||
          res.chainEscrowStatus === "NOT_CREATED")
      ) {
        setProgressStage("syncing");
        await continuePendingPolling(res.request.id, sessionToken);
      }
    } catch (err) {
      if (err instanceof FundingError) {
        if (err.requestId) {
          setTrackedRequestId((prev) => prev ?? err.requestId ?? null);
        }
        if (err.status === 401 || err.code === "session_expired") {
          setErrorMessage(
            `${err.message} Click "Verify wallet" above to renew.`,
          );
        } else {
          setErrorMessage(err.message);
        }
      } else {
        setErrorMessage(mapWalletError(err).message);
      }
    } finally {
      inFlightRef.current = false;
      setBusy(false);
      setProgressStage(null);
    }
  }

  async function handleSyncNow() {
    if (inFlightRef.current || !sessionToken) return;
    const activeRequestId = requestId ?? trackedRequestId;
    if (!activeRequestId) return;
    inFlightRef.current = true;
    pollGenRef.current += 1;
    setBusy(true);
    setErrorMessage(null);
    setProgressStage("syncing");
    try {
      const res = await syncRequestFunding(
        { token: sessionToken, requestId: activeRequestId },
        { fetchFn: fetch },
      );
      setResult(res);
      setTrackedRequestId(res.request.id);
      if (
        res.outcome === "confirmed" ||
        res.outcome === "failed" ||
        res.outcome === "reconciliation_required" ||
        res.outcome === "ready_to_sign"
      ) {
        onFinishedRef.current?.(res);
      }
      if (res.outcome === "pending") {
        void continuePendingPolling(activeRequestId, sessionToken);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof FundingError
          ? err.message
          : "Could not reach the server to sync chain status. Please retry.",
      );
    } finally {
      inFlightRef.current = false;
      setBusy(false);
      setProgressStage(null);
    }
  }

  const activeRequestId = requestId ?? trackedRequestId;
  const statusMessage =
    result?.message ??
    (isConfirmedEscrow
      ? currentStatus === "EXPIRED"
        ? "Escrow was funded on Stellar Testnet and its expiry has now passed. An expired refund is available below."
        : "Escrow is funded on-chain on Stellar Testnet and verified by the server. Evidence submission is open until expiry."
      : currentStatus === "FUNDING_PENDING"
        ? "Funding is pending chain confirmation. Reloading never resends a transaction; sync reconciles status from the chain."
        : currentStatus === "FUNDING_FAILED"
          ? "The last funding attempt did not fund escrow on-chain. Retry reuses the same request_id — it never double-funds an already funded request."
          : currentStatus === "RECONCILIATION_REQUIRED"
            ? "On-chain or stored parameters diverge and need manual review. Funding is paused so rewards cannot be misallocated."
            : null);

  const publicHref =
    activeRequestId &&
    currentStatus &&
    PUBLIC_REQUEST_STATUSES.includes(currentStatus)
      ? `/requests/${activeRequestId}`
      : null;

  return (
    <div
      className="border-border bg-background/60 space-y-3 rounded-lg border p-4 text-sm"
      data-testid="funding-controls"
      data-request-id={activeRequestId ?? ""}
      data-funding-status={currentStatus ?? ""}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <SourceBadge kind="live" />
          {currentStatus ? (
            <StatusBadge status={currentStatus} />
          ) : (
            <span className="text-muted text-xs">
              Not created in Supabase yet
            </span>
          )}
        </div>
        <span className="text-muted text-xs" data-testid="funding-reward-label">
          {mode === "draft" && draft
            ? `Reward: ${formatStroops(BigInt(draft.reward_stroops))} XLM (escrowed on-chain)`
            : "Testnet escrow"}
        </span>
      </div>

      {!sessionToken && (
        <div
          className="rounded-md border border-amber-600/30 bg-amber-500/5 p-3 text-xs"
          data-testid="funding-wallet-gate"
        >
          {state.status === "not_installed" ? (
            <p className="text-foreground">
              Freighter extension was not detected in this browser. Install
              Freighter and set it to Stellar Testnet to sign funding
              transactions.{" "}
              <a
                href={FREIGHTER_INSTALL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent font-semibold hover:underline"
              >
                Install Freighter ↗
              </a>
            </p>
          ) : state.status !== "connected" ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted">
                Connect your Freighter wallet on Testnet and verify the free
                challenge before funding escrow.
              </span>
              <button
                type="button"
                onClick={() => void connect()}
                className="bg-accent hover:bg-accent-strong rounded-md px-3 py-1.5 font-semibold text-white"
              >
                Connect Freighter wallet
              </button>
            </div>
          ) : !isTestnet ? (
            <p className="font-medium text-red-700 dark:text-red-300">
              Wallet is connected to{" "}
              {state.network?.label ?? "a non-Testnet network"}. Switch
              Freighter to Stellar Testnet to fund on-chain.
            </p>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted">
                Wallet {state.address ? shortenAddress(state.address) : ""} is
                connected on Testnet. Verify ownership (free signature, 0 XLM)
                to fund or reconcile requests.
              </span>
              <button
                type="button"
                disabled={state.session.status === "verifying"}
                onClick={() => void verifySession()}
                className="bg-accent hover:bg-accent-strong rounded-md px-3 py-1.5 font-semibold text-white disabled:opacity-60"
                data-testid="funding-verify-wallet-button"
              >
                {state.session.status === "verifying"
                  ? "Verify in Freighter…"
                  : "Verify wallet"}
              </button>
            </div>
          )}
        </div>
      )}

      {statusMessage && (
        <p
          role="status"
          aria-live="polite"
          className="text-muted text-xs leading-relaxed"
          data-testid="funding-message"
        >
          {statusMessage}
          {result?.confirmedLedger
            ? ` Confirmed at ledger ${result.confirmedLedger}.`
            : ""}
          {lastSyncedAt ? ` Last synced ${formatDateTime(lastSyncedAt)}.` : ""}
        </p>
      )}

      {progressStage && (
        <p
          role="status"
          className="text-accent text-xs font-semibold"
          data-testid="funding-progress"
        >
          {STAGE_LABELS[progressStage]}
        </p>
      )}

      {errorMessage && (
        <p
          role="alert"
          className="rounded-md border border-red-700/40 bg-red-500/10 p-2.5 text-xs text-red-800 dark:text-red-200"
          data-testid="funding-error"
        >
          {errorMessage}
        </p>
      )}

      {isConfirmedEscrow && activeRequestId && (
        <div
          className="rounded-md border border-emerald-600/30 bg-emerald-500/5 p-3"
          data-testid="funding-confirmed-panel"
        >
          <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-200">
            Funded on-chain · status {currentStatus}
          </p>
          {publicHref && (
            <Link
              href={publicHref}
              data-testid="public-request-link"
              className="text-accent mt-1 inline-block text-xs font-semibold hover:underline"
            >
              Open public request page →
            </Link>
          )}
        </div>
      )}

      {NON_FUNDABLE_STATUSES.has(currentStatus ?? "DRAFT") && (
        <p className="text-muted text-xs">
          This request has moved past the funding stage; escrow funding actions
          are disabled here.
        </p>
      )}

      {activeRequestId &&
        sessionToken &&
        sessionWallet &&
        (currentStatus === "EXPIRED" ||
          currentStatus === "REFUND_PENDING" ||
          currentStatus === "REFUND_FAILED" ||
          currentStatus === "REFUNDED") && (
          <SettlementControls
            action="REFUND"
            requestId={activeRequestId}
            token={sessionToken}
            sessionWallet={sessionWallet}
            status={currentStatus}
            expiresAt={result?.request.expires_at ?? initialExpiresAt ?? ""}
            initialPayoutTxHash={
              result?.request.payout_tx_hash ?? initialPayoutTxHash
            }
            initialRefundTxHash={
              result?.request.refund_tx_hash ?? initialRefundTxHash
            }
            expireSession={expireSession}
            onSettled={(res) => onSettlementFinishedRef.current?.(res)}
          />
        )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        {!isConfirmedEscrow &&
          canRetryFunding &&
          !NON_FUNDABLE_STATUSES.has(currentStatus ?? "DRAFT") && (
            <button
              type="button"
              disabled={busy || !sessionToken || !isTestnet}
              onClick={() => void handlePrimary()}
              data-testid="funding-primary-button"
              className="bg-accent hover:bg-accent-strong rounded-md px-4 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy
                ? "Working…"
                : currentStatus === "FUNDING_PENDING"
                  ? "Sync / resume funding"
                  : activeRequestId
                    ? "Fund / retry escrow on Testnet"
                    : "Create & fund escrow on Testnet"}
            </button>
          )}

        {activeRequestId &&
          !NON_FUNDABLE_STATUSES.has(currentStatus ?? "DRAFT") && (
            <button
              type="button"
              disabled={busy || !sessionToken}
              onClick={() => void handleSyncNow()}
              data-testid="funding-sync-button"
              className="border-border text-foreground hover:bg-surface rounded-md border px-3 py-2 text-xs font-semibold disabled:opacity-60"
            >
              {busy ? "Syncing…" : "Sync chain status"}
            </button>
          )}

        {currentStatus === "FUNDING_PENDING" && !sessionToken && (
          <span className="text-muted text-xs">
            Verify your wallet to reconcile this pending request.
          </span>
        )}
      </div>

      {(contractId ||
        chainRequestId ||
        fundingTxHash ||
        candidateSubmittedTxHash ||
        result?.request.payout_tx_hash ||
        initialPayoutTxHash ||
        result?.request.refund_tx_hash ||
        initialRefundTxHash ||
        lastSyncedAt) && (
        <div className="border-border border-t pt-3">
          <FundingStatusLinks
            contractId={contractId}
            chainRequestId={chainRequestId}
            fundingTxHash={fundingTxHash}
            submittedTxHash={candidateSubmittedTxHash}
            payoutTxHash={result?.request.payout_tx_hash ?? initialPayoutTxHash}
            refundTxHash={result?.request.refund_tx_hash ?? initialRefundTxHash}
            lastSyncedAt={lastSyncedAt}
          />
        </div>
      )}
    </div>
  );
}
