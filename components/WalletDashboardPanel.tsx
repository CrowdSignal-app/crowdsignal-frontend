"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useWallet } from "./WalletProvider";
import { CopyButton } from "./CopyButton";
import { FundingControls } from "./FundingControls";
import { SourceBadge } from "./SourceBadge";
import { StatusBadge } from "./StatusBadge";
import { shortenAddress, formatDateTime, formatXlm } from "@/lib/format";
import {
  fetchReadableRequestTitles,
  fetchWalletRequests,
  fetchWalletSubmissions,
} from "@/lib/supabase";
import {
  FREIGHTER_DOCS_URL,
  FREIGHTER_INSTALL_URL,
} from "@/lib/wallet/constants";
import { sessionStatusLabel } from "@/lib/wallet/helpers";
import {
  PUBLIC_REQUEST_STATUSES,
  REQUEST_CATEGORY_LABELS,
  type LiveRequest,
  type LiveSubmission,
} from "@/lib/types";

function isSessionAuthFailure(message: string): boolean {
  return /jwt expired|jwt is invalid|invalid jwt|PGRST301/i.test(message);
}

function SessionActionButton({
  label,
  onClick,
  disabled,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="bg-accent hover:bg-accent-strong rounded-md px-3.5 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
    >
      {label}
    </button>
  );
}

export function WalletSessionPanel() {
  const { state, connect, verifySession, disconnect, refreshWallet } =
    useWallet();
  const { session } = state;

  const isTestnet = state.network?.isTestnet === true;
  const showVerifyButton =
    state.status === "connected" &&
    isTestnet &&
    session.status !== "verified" &&
    session.status !== "verifying";

  return (
    <section
      aria-labelledby="wallet-session-heading"
      className="border-border bg-surface rounded-xl border p-5"
      data-testid="wallet-session-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="wallet-session-heading" className="text-base font-semibold">
          Wallet session &amp; Testnet identity
        </h2>
        <span
          className="text-muted text-xs"
          data-testid="wallet-session-status"
        >
          {sessionStatusLabel(session.status)}
        </span>
      </div>

      <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-muted text-xs">Wallet status</dt>
          <dd
            className="mt-0.5 font-medium capitalize"
            data-testid="panel-wallet-status"
          >
            {state.status === "not_installed"
              ? "Freighter not detected"
              : state.status === "initializing"
                ? "Checking…"
                : state.status}
          </dd>
        </div>
        <div>
          <dt className="text-muted text-xs">Public key (G…)</dt>
          <dd
            className="mt-0.5 font-mono text-xs"
            data-testid="panel-wallet-address"
          >
            {state.address ? (
              <span className="inline-flex flex-wrap items-center gap-2">
                <span title={state.address}>
                  {shortenAddress(state.address)}
                </span>
                <CopyButton value={state.address} label="Copy public key" />
              </span>
            ) : (
              "Not connected"
            )}
          </dd>
        </div>
        <div>
          <dt className="text-muted text-xs">Active network</dt>
          <dd className="mt-0.5 font-medium" data-testid="panel-wallet-network">
            {state.status === "connected"
              ? (state.network?.label ?? "Unknown network")
              : "—"}
            {state.status === "connected" && (
              <span className="text-muted ml-1 text-xs">
                {isTestnet ? "(Stellar Testnet)" : "(not Testnet)"}
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-muted text-xs">Session expiry (UTC)</dt>
          <dd className="mt-0.5 text-xs" data-testid="panel-session-expiry">
            {session.status === "verified"
              ? formatDateTime(session.expiresAt)
              : "No active session"}
          </dd>
        </div>
      </dl>

      {(session.status === "expired" || session.status === "error") && (
        <p
          className="text-muted mt-3 text-xs"
          data-testid="panel-session-reason"
        >
          {session.reason}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {state.status === "not_installed" ? (
          <>
            <a
              href={FREIGHTER_INSTALL_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="bg-accent hover:bg-accent-strong rounded-md px-3.5 py-2 text-xs font-semibold text-white"
            >
              Install Freighter extension
            </a>
            <a
              href={FREIGHTER_DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent text-xs font-medium hover:underline"
            >
              Freighter docs (new tab) ↗
            </a>
          </>
        ) : state.status === "disconnected" || state.status === "connecting" ? (
          <SessionActionButton
            label={
              state.status === "connecting"
                ? "Connecting…"
                : "Connect Freighter wallet"
            }
            disabled={state.status === "connecting"}
            onClick={() => void connect()}
          />
        ) : (
          <>
            {showVerifyButton && (
              <SessionActionButton
                label={
                  session.status === "expired"
                    ? "Verify wallet to renew"
                    : "Verify wallet (sign challenge)"
                }
                onClick={() => void verifySession()}
              />
            )}
            {session.status === "verifying" && (
              <span className="text-muted text-xs" role="status">
                Waiting for signature in Freighter…
              </span>
            )}
            <button
              type="button"
              onClick={() => void refreshWallet()}
              className="border-border rounded-md border px-3 py-2 text-xs font-medium"
            >
              Re-check wallet &amp; network
            </button>
            <button
              type="button"
              onClick={() => void disconnect()}
              className="border-border text-muted hover:text-foreground rounded-md border px-3 py-2 text-xs font-medium"
            >
              Disconnect
            </button>
          </>
        )}
      </div>

      <p className="text-muted mt-4 text-xs leading-relaxed">
        Verification asks Freighter to sign a SEP-53 text challenge bound to
        this domain, wallet, nonce, and 5-minute expiry. It is free (0 XLM),
        does not broadcast a transaction, and never asks for your secret seed.
        The issued 15-minute JWT is held <strong>in memory only</strong> (never
        in localStorage) and is discarded immediately on disconnect, wallet
        account change, session expiry, or switching away from Stellar Testnet.
        Chain transactions and wallet-authenticated sessions are blocked on
        non-Testnet networks.
      </p>
      <p className="text-muted mt-2 text-xs">
        Milestone scope: connecting a wallet proves identity and unlocks
        RLS-protected reads here. Escrow deployment &amp; Testnet funding (M7)
        are live and reconciled against the chain, and wallet-authenticated
        evidence submissions with private photo storage (M8) are enabled on
        funded OPEN requests until expiry.
      </p>
    </section>
  );
}

function SignInRequiredCard({
  feature,
  detail,
}: {
  feature: string;
  detail: string;
}) {
  const { state, connect, verifySession } = useWallet();
  const isTestnet = state.network?.isTestnet === true;

  return (
    <div
      className="border-border bg-surface rounded-xl border border-dashed p-6"
      data-testid="wallet-signin-required"
    >
      <h3 className="text-foreground text-sm font-semibold">{feature}</h3>
      <p className="text-muted mt-1 text-sm">{detail}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {state.status === "disconnected" || state.status === "connecting" ? (
          <SessionActionButton
            label="Connect Freighter wallet"
            onClick={() => void connect()}
            disabled={state.status === "connecting"}
          />
        ) : state.status === "connected" &&
          isTestnet &&
          state.session.status !== "verifying" ? (
          <SessionActionButton
            label="Verify wallet to load your data"
            onClick={() => void verifySession()}
          />
        ) : state.status === "not_installed" ? (
          <a
            href={FREIGHTER_INSTALL_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent text-xs font-semibold hover:underline"
          >
            Install Freighter extension (new tab) ↗
          </a>
        ) : null}
        {state.status === "connected" && !isTestnet && (
          <span className="text-xs font-medium text-red-700 dark:text-red-300">
            Blocked: switch Freighter to Testnet first.
          </span>
        )}
      </div>
    </div>
  );
}

export function WalletRequestsPanel() {
  const { state, expireSession } = useWallet();
  const { session } = state;

  if (session.status !== "verified") {
    return (
      <SignInRequiredCard
        feature="Your Supabase requests require wallet verification"
        detail="Connect your Freighter wallet and verify ownership on Stellar Testnet to read requests where you are the requester (including rows RLS hides from anonymous visitors, such as DRAFT and FUNDING_PENDING), reconcile funding status, and fund escrow on-chain."
      />
    );
  }

  return (
    <WalletRequestsList
      key={session.token}
      token={session.token}
      walletAddress={session.walletAddress}
      expireSession={expireSession}
    />
  );
}

function WalletRequestsList({
  token,
  walletAddress,
  expireSession,
}: {
  token: string;
  walletAddress: string;
  expireSession: (reason: string) => void;
}) {
  const [result, setResult] = useState<
    { ok: true; data: LiveRequest[] } | { ok: false; error: string } | null
  >(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void fetchWalletRequests(token, walletAddress).then((res) => {
      if (!active) return;
      setResult(res);
      if (!res.ok && isSessionAuthFailure(res.error)) {
        expireSession(
          "Wallet session was rejected by Supabase. Verify your wallet to renew.",
        );
      }
    });
    return () => {
      active = false;
    };
  }, [token, walletAddress, attempt, expireSession]);

  return (
    <div className="space-y-3" data-testid="wallet-live-requests">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SourceBadge kind="live" />
          <span className="text-muted text-xs">
            Requests owned by {shortenAddress(walletAddress)} via Supabase RLS
          </span>
        </div>
        <button
          type="button"
          onClick={() => setAttempt((value) => value + 1)}
          className="border-border rounded-md border px-2.5 py-1 text-xs font-medium"
        >
          Refresh wallet rows
        </button>
      </div>

      {result === null ? (
        <div
          role="status"
          className="border-border text-muted rounded-xl border p-6 text-sm"
        >
          Loading your wallet&apos;s requests from Supabase…
        </div>
      ) : !result.ok ? (
        <div
          role="alert"
          className="rounded-xl border border-red-700/40 bg-red-500/10 p-4 text-sm"
        >
          <p className="font-semibold">Could not load your Supabase requests</p>
          <p className="text-muted mt-1 text-xs">{result.error}</p>
          <button
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
            className="text-accent mt-2 text-xs font-semibold hover:underline"
          >
            Retry
          </button>
        </div>
      ) : result.data.length === 0 ? (
        <div className="border-border bg-surface rounded-xl border border-dashed p-6 text-sm">
          <p className="text-foreground font-semibold">
            No Supabase requests belong to this wallet yet
          </p>
          <p className="text-muted mt-1 text-xs">
            <Link
              href="/requests/new"
              className="text-accent font-semibold hover:underline"
            >
              Create and fund a request on Stellar Testnet →
            </Link>{" "}
            Items under <code>LOCAL BROWSER DRAFT</code> above are saved only in
            this browser and are not Supabase rows or funded requests.
          </p>
        </div>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {result.data.map((request) => {
            const publiclyReadable = PUBLIC_REQUEST_STATUSES.includes(
              request.status,
            );
            return (
              <li
                key={request.id}
                data-request-id={request.id}
                className="border-border bg-surface flex flex-col gap-2 rounded-xl border p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted text-xs font-semibold uppercase">
                    {REQUEST_CATEGORY_LABELS[request.category]}
                  </span>
                  <StatusBadge status={request.status} />
                </div>
                <h4 className="text-foreground text-sm font-semibold">
                  {request.title}
                </h4>
                <p className="text-muted line-clamp-2 text-xs">
                  {request.question}
                </p>
                <p className="text-muted text-xs">
                  {request.place_name} · {formatXlm(request.reward_stroops)} ·
                  expires {formatDateTime(request.expires_at)}
                </p>
                <FundingControls
                  key={`${request.id}:${request.status}`}
                  mode="request"
                  requestId={request.id}
                  initialStatus={request.status}
                  initialContractId={request.contract_id}
                  initialChainRequestId={request.chain_request_id}
                  initialFundingTxHash={request.funding_tx_hash}
                  initialPayoutTxHash={request.payout_tx_hash}
                  initialRefundTxHash={request.refund_tx_hash}
                  initialExpiresAt={request.expires_at}
                  initialLastSyncedAt={request.last_synced_at ?? null}
                  onFinished={() => setAttempt((value) => value + 1)}
                  onSettlementFinished={() => setAttempt((value) => value + 1)}
                />
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2">
                  <SourceBadge kind="live" />
                  {publiclyReadable ? (
                    <Link
                      href={`/requests/${request.id}`}
                      className="text-accent text-xs font-semibold hover:underline"
                    >
                      View public request →
                    </Link>
                  ) : (
                    <span className="text-muted text-[11px]">
                      Owner-visible via RLS (public detail page serves public
                      statuses only)
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function WalletSubmissionsPanel() {
  const { state, expireSession } = useWallet();
  const { session } = state;

  if (session.status !== "verified") {
    return (
      <SignInRequiredCard
        feature="Your Supabase submissions require wallet verification"
        detail="Connect and verify a wallet on Stellar Testnet to read submissions your wallet contributed or is allowed to read via RLS. Funded OPEN requests accept new evidence submissions from separate contributor wallets."
      />
    );
  }

  return (
    <WalletSubmissionsList
      key={session.token}
      token={session.token}
      walletAddress={session.walletAddress}
      expireSession={expireSession}
    />
  );
}

function WalletSubmissionsList({
  token,
  walletAddress,
  expireSession,
}: {
  token: string;
  walletAddress: string;
  expireSession: (reason: string) => void;
}) {
  const [result, setResult] = useState<{
    submissions: LiveSubmission[];
    titles: Record<string, string>;
    error: string | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void fetchWalletSubmissions(token, walletAddress).then(
      async (subsResult) => {
        if (!active) return;
        if (!subsResult.ok) {
          setResult({ submissions: [], titles: {}, error: subsResult.error });
          if (isSessionAuthFailure(subsResult.error)) {
            expireSession(
              "Wallet session was rejected by Supabase. Verify your wallet to renew.",
            );
          }
          return;
        }
        const titlesResult = await fetchReadableRequestTitles(
          token,
          subsResult.data.map((row) => row.request_id),
        );
        if (!active) return;
        setResult({
          submissions: subsResult.data,
          titles: titlesResult.ok ? titlesResult.data : {},
          error: null,
        });
      },
    );
    return () => {
      active = false;
    };
  }, [token, walletAddress, attempt, expireSession]);

  return (
    <div className="space-y-3" data-testid="wallet-live-submissions">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SourceBadge kind="live" />
          <span className="text-muted text-xs">
            Submissions by {shortenAddress(walletAddress)} visible through RLS
          </span>
        </div>
        <button
          type="button"
          onClick={() => setAttempt((value) => value + 1)}
          className="border-border rounded-md border px-2.5 py-1 text-xs font-medium"
        >
          Refresh submissions
        </button>
      </div>

      {result === null ? (
        <div
          role="status"
          className="border-border text-muted rounded-xl border p-6 text-sm"
        >
          Loading your Supabase submissions…
        </div>
      ) : result.error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-700/40 bg-red-500/10 p-4 text-sm"
        >
          <p className="font-semibold">Could not load submissions</p>
          <p className="text-muted mt-1 text-xs">{result.error}</p>
          <button
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
            className="text-accent mt-2 text-xs font-semibold hover:underline"
          >
            Retry
          </button>
        </div>
      ) : result.submissions.length === 0 ? (
        <div className="border-border bg-surface rounded-xl border border-dashed p-6 text-sm">
          <p className="text-foreground font-semibold">
            No Supabase submissions for this wallet yet
          </p>
          <p className="text-muted mt-1 text-xs">
            Open a funded request from the public feed and submit evidence with
            your verified wallet to persist a submission here. Local browser
            submission previews are listed under{" "}
            <code>LOCAL BROWSER DRAFT</code> and are not stored in Supabase.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {result.submissions.map((submission) => (
            <li
              key={submission.id}
              className="border-border bg-surface rounded-xl border p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-foreground text-sm font-semibold">
                  {result.titles[submission.request_id] ??
                    `Request ${shortenAddress(submission.request_id)} (title not public/visible)`}
                </span>
                <div className="flex items-center gap-2">
                  <span className="border-border text-muted rounded border px-2 py-0.5 text-[11px] font-semibold">
                    {submission.status}
                  </span>
                  <SourceBadge kind="live" />
                </div>
              </div>
              <p className="text-foreground mt-2 text-sm">
                {submission.answer}
              </p>
              <p className="text-muted mt-1 text-xs">
                {submission.explanation}
              </p>
              {submission.additional_note && (
                <p className="text-muted mt-1 text-xs">
                  Note: {submission.additional_note}
                </p>
              )}
              <p className="text-muted mt-2 text-xs">
                {formatDateTime(submission.submitted_at)} ·{" "}
                {submission.location_shared
                  ? "Location shared with requester"
                  : "No location shared"}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px]">
                <Link
                  href={`/requests/${submission.request_id}`}
                  className="text-accent font-semibold hover:underline"
                >
                  View request →
                </Link>
                <span className="text-muted">
                  Private evidence is visible on the requester&apos;s review
                  page; payout is authorized there by the requester.
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
