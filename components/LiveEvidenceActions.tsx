"use client";

import Link from "next/link";
import { WalletControls } from "@/components/WalletControls";
import { useWallet } from "@/components/WalletProvider";
import { SourceBadge } from "@/components/SourceBadge";

export function LiveEvidenceActions({
  requestId,
  requesterWallet,
  canSubmit,
}: {
  requestId: string;
  requesterWallet: string;
  canSubmit: boolean;
}) {
  const { state } = useWallet();
  const session = state.session;
  const isRequester =
    session.status === "verified" && session.walletAddress === requesterWallet;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SourceBadge kind="live" />
        <span className="text-muted text-xs">
          Evidence access is enforced by RLS; only you and the requester can
          read private submissions and photos.
        </span>
      </div>
      {session.status !== "verified" ? (
        <div className="space-y-2">
          <p className="text-muted text-xs">
            Connect and verify a Stellar Testnet wallet to submit evidence or
            review submissions for this request.
          </p>
          <WalletControls />
        </div>
      ) : isRequester ? (
        <Link
          href={`/requests/${requestId}/review`}
          className="bg-accent hover:bg-accent-strong inline-block rounded-md px-4 py-2 text-sm font-semibold text-white"
        >
          Review submissions for this request
        </Link>
      ) : canSubmit ? (
        <Link
          href={`/requests/${requestId}/submit`}
          className="bg-accent hover:bg-accent-strong inline-block rounded-md px-4 py-2 text-sm font-semibold text-white"
        >
          Submit evidence as a contributor
        </Link>
      ) : (
        <p className="text-muted text-xs">
          This request is not open for new evidence (it may be expired or in a
          terminal state).
        </p>
      )}
      <p className="text-muted text-xs">
        A photo or location pin is an evidence signal, not proof of truth or
        physical presence. The requester authorizes payout on-chain from the
        review page after selecting a submission.
      </p>
    </div>
  );
}
