import { mapWalletError, WalletError } from "./errors";
import { verifyWalletTokenWithSupabase } from "../supabase";
import type {
  WalletAdapter,
  WalletChallengeResponse,
  WalletVerifyResponse,
} from "./types";

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

function resolveFetch(fetchFn?: FetchLike): FetchLike {
  if (fetchFn) return fetchFn;
  return (input, init) => fetch(input, init);
}

function errorMessageForStatus(status: number, fallback: string): string {
  return `${fallback} (HTTP ${status})`;
}

export async function verifyWalletSessionFlow(params: {
  adapter: WalletAdapter;
  expectedAddress: string;
  fetchFn?: FetchLike;
  verifyToken?: (token: string, walletAddress: string) => Promise<void>;
}): Promise<{ token: string; walletAddress: string; expiresAt: string }> {
  const { adapter, expectedAddress } = params;
  const doFetch = resolveFetch(params.fetchFn);
  const verifyToken =
    params.verifyToken ??
    ((token: string, wallet: string) =>
      verifyWalletTokenWithSupabase(token, wallet));

  const preSnapshot = await adapter.readSnapshot();
  if (
    !preSnapshot.network?.isTestnet ||
    !preSnapshot.network.networkPassphrase
  ) {
    throw new WalletError(
      "wrong_network",
      "Switch Freighter to Stellar Testnet before signing an ownership challenge.",
    );
  }
  if (preSnapshot.address !== expectedAddress) {
    throw new WalletError(
      "account_mismatch",
      "The wallet account changed. Reconnect or verify the currently active account.",
    );
  }

  let challengeRes: Response;
  try {
    challengeRes = await doFetch("/api/auth/wallet/challenge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({ wallet_address: expectedAddress }),
    });
  } catch (err) {
    throw mapWalletError(err, {
      defaultCode: "network_unreachable",
      defaultMessage: "Could not reach the challenge endpoint.",
    });
  }

  let challengeBody: unknown;
  try {
    challengeBody = await challengeRes.json();
  } catch {
    throw new WalletError(
      "network_unreachable",
      errorMessageForStatus(
        challengeRes.status,
        "Invalid JSON from challenge endpoint.",
      ),
    );
  }

  if (!challengeRes.ok) {
    throw mapWalletError(challengeBody, {
      defaultCode:
        challengeRes.status >= 500 ? "network_unreachable" : "unknown",
      defaultMessage: errorMessageForStatus(
        challengeRes.status,
        "Challenge request failed",
      ),
    });
  }

  const challenge =
    challengeBody && typeof challengeBody === "object"
      ? (challengeBody as Partial<WalletChallengeResponse>).challenge
      : undefined;
  if (
    !challenge ||
    typeof challenge.message !== "string" ||
    typeof challenge.nonce !== "string" ||
    typeof challenge.expires_at !== "string" ||
    challenge.wallet_address !== expectedAddress
  ) {
    throw new WalletError(
      "challenge_invalid",
      "Server returned a malformed wallet challenge.",
    );
  }

  const signed = await adapter
    .signMessage({
      message: challenge.message,
      address: expectedAddress,
      networkPassphrase: preSnapshot.network.networkPassphrase,
    })
    .catch((err: unknown) => {
      throw mapWalletError(err);
    });

  const postSnapshot = await adapter.readSnapshot();
  if (!postSnapshot.network?.isTestnet) {
    throw new WalletError(
      "wrong_network",
      "Wallet network switched away from Testnet during signing. Session was not created.",
    );
  }
  if (postSnapshot.address !== expectedAddress) {
    throw new WalletError(
      "account_mismatch",
      "Wallet account changed during signing. Session was not created.",
    );
  }

  let verifyRes: Response;
  try {
    verifyRes = await doFetch("/api/auth/wallet/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({
        wallet_address: expectedAddress,
        nonce: challenge.nonce,
        signature: signed.signedMessage,
        network_passphrase: postSnapshot.network.networkPassphrase,
      }),
    });
  } catch (err) {
    throw mapWalletError(err, {
      defaultCode: "network_unreachable",
      defaultMessage: "Could not reach the session verification endpoint.",
    });
  }

  let verifyBody: unknown;
  try {
    verifyBody = await verifyRes.json();
  } catch {
    throw new WalletError(
      "network_unreachable",
      errorMessageForStatus(
        verifyRes.status,
        "Invalid JSON from verify endpoint.",
      ),
    );
  }

  if (!verifyRes.ok) {
    throw mapWalletError(verifyBody, {
      defaultCode: verifyRes.status >= 500 ? "network_unreachable" : "unknown",
      defaultMessage: errorMessageForStatus(
        verifyRes.status,
        "Session verification failed",
      ),
    });
  }

  const verified = verifyBody as Partial<WalletVerifyResponse>;
  if (
    typeof verified.token !== "string" ||
    !verified.token ||
    verified.wallet_address !== expectedAddress ||
    typeof verified.expires_at !== "string" ||
    !Number.isFinite(Date.parse(verified.expires_at))
  ) {
    throw new WalletError(
      "session_expired",
      "Server returned an invalid session payload.",
    );
  }

  await verifyToken(verified.token, expectedAddress);

  return {
    token: verified.token,
    walletAddress: expectedAddress,
    expiresAt: new Date(verified.expires_at).toISOString(),
  };
}

export async function signTransactionFlow(params: {
  adapter: WalletAdapter;
  xdr: string;
  address: string;
}): Promise<{ signedTxXdr: string; signerAddress: string }> {
  const { adapter, xdr, address } = params;
  if (!xdr) {
    throw new WalletError(
      "unknown",
      "Transaction XDR is required for signing.",
    );
  }
  const snapshot = await adapter.readSnapshot();
  if (!snapshot.network?.isTestnet) {
    throw new WalletError(
      "wrong_network",
      "Switch Freighter to Stellar Testnet before signing transactions.",
    );
  }
  if (snapshot.address !== address) {
    throw new WalletError(
      "account_mismatch",
      "Connected wallet account does not match the signer address.",
    );
  }
  return adapter
    .signTransaction({
      xdr,
      address,
      networkPassphrase: snapshot.network.networkPassphrase,
    })
    .catch((err: unknown) => {
      throw mapWalletError(err);
    });
}
