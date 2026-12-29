import { CopyButton } from "@/components/CopyButton";
import { formatDateTime } from "@/lib/format";
import { contractExplorerUrl, txExplorerUrl } from "@/lib/funding/shared";

interface FundingStatusLinksProps {
  contractId?: string | null;
  chainRequestId?: string | null;
  fundingTxHash?: string | null;
  submittedTxHash?: string | null;
  lastSyncedAt?: string | null;
}

export function FundingStatusLinks({
  contractId,
  chainRequestId,
  fundingTxHash,
  submittedTxHash,
  lastSyncedAt,
}: FundingStatusLinksProps) {
  const contractUrl = contractExplorerUrl(contractId);
  const fundingTxUrl = txExplorerUrl(fundingTxHash);
  const submittedTxUrl = txExplorerUrl(submittedTxHash);
  const showSubmittedCandidate =
    Boolean(submittedTxHash) && submittedTxHash !== fundingTxHash;

  return (
    <dl className="grid gap-3 text-xs sm:grid-cols-2">
      {chainRequestId && (
        <div className="sm:col-span-2">
          <dt className="text-muted font-medium">
            Chain request ID (32-byte hex)
          </dt>
          <dd className="text-foreground mt-0.5 flex flex-wrap items-center gap-2 font-mono break-all">
            <span data-testid="chain-request-id-value">{chainRequestId}</span>
            <CopyButton value={chainRequestId} label="Copy chain request ID" />
          </dd>
        </div>
      )}

      <div className="sm:col-span-2">
        <dt className="text-muted font-medium">Escrow contract ID (Testnet)</dt>
        <dd className="text-foreground mt-0.5 flex flex-wrap items-center gap-2 font-mono break-all">
          {contractId ? (
            <>
              <span data-testid="contract-id-value">{contractId}</span>
              <CopyButton value={contractId} label="Copy contract ID" />
            </>
          ) : (
            <span className="text-muted font-sans">
              Not recorded on this row yet
            </span>
          )}
        </dd>
        {contractUrl && (
          <a
            href={contractUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="contract-explorer-link"
            className="text-accent mt-1 inline-block font-semibold hover:underline"
          >
            View contract on Stellar Expert (new tab) ↗
          </a>
        )}
      </div>

      <div>
        <dt className="text-muted font-medium">
          Confirmed funding transaction hash
        </dt>
        <dd className="text-foreground mt-0.5 font-mono break-all">
          {fundingTxHash ? (
            <span
              className="inline-flex flex-wrap items-center gap-2"
              data-testid="funding-tx-hash-wrap"
            >
              <span data-testid="funding-tx-hash-value">{fundingTxHash}</span>
              <CopyButton value={fundingTxHash} label="Copy funding tx hash" />
            </span>
          ) : (
            <span className="text-muted font-sans">
              None confirmed yet (hashes are never invented)
            </span>
          )}
        </dd>
        {fundingTxHash && fundingTxUrl && (
          <a
            href={fundingTxUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="funding-tx-explorer-link"
            className="text-accent mt-1 inline-block font-semibold hover:underline"
          >
            View funding tx on Stellar Expert (new tab) ↗
          </a>
        )}
      </div>

      <div>
        <dt className="text-muted font-medium">
          Submitted tx hash (unconfirmed candidate)
        </dt>
        <dd className="text-foreground mt-0.5 font-mono break-all">
          {showSubmittedCandidate && submittedTxHash ? (
            <span
              className="inline-flex flex-wrap items-center gap-2"
              data-testid="submitted-tx-hash-wrap"
            >
              <span data-testid="submitted-tx-hash-value">
                {submittedTxHash}
              </span>
              <CopyButton
                value={submittedTxHash}
                label="Copy submitted tx hash"
              />
            </span>
          ) : (
            <span className="text-muted font-sans">None</span>
          )}
        </dd>
        {showSubmittedCandidate && submittedTxHash && submittedTxUrl && (
          <>
            <p className="text-muted mt-1 text-[11px]">
              Candidate only — NOT treated as funded until the chain and server
              verify confirmation and parameters.
            </p>
            <a
              href={submittedTxUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="submitted-tx-explorer-link"
              className="text-accent mt-1 inline-block font-semibold hover:underline"
            >
              Check candidate tx on Stellar Expert (new tab) ↗
            </a>
          </>
        )}
      </div>

      <div className="sm:col-span-2">
        <dt className="text-muted font-medium">Last chain sync (UTC)</dt>
        <dd className="text-foreground mt-0.5" data-testid="last-chain-sync">
          {lastSyncedAt ? formatDateTime(lastSyncedAt) : "Not synced yet"}
        </dd>
      </div>
    </dl>
  );
}
