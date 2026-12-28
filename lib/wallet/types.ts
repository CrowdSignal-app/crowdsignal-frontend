import type { WalletErrorCode } from "./errors";
import type { NetworkIdentity } from "./constants";

export type { NetworkIdentity };

export type WalletStatus =
  | "initializing"
  | "not_installed"
  | "disconnected"
  | "connecting"
  | "connected";

export type WalletSessionState =
  | { status: "none" }
  | { status: "verifying" }
  | {
      status: "verified";
      token: string;
      walletAddress: string;
      expiresAt: string;
    }
  | { status: "expired"; reason: string }
  | { status: "error"; reason: string };

export interface WalletErrorInfo {
  code: WalletErrorCode;
  message: string;
}

export interface WalletState {
  status: WalletStatus;
  address: string | null;
  network: NetworkIdentity | null;
  session: WalletSessionState;
  lastError: WalletErrorInfo | null;
  notice: string | null;
  disconnectNotice: string | null;
  manuallyDisconnected: boolean;
}

export interface WalletSnapshot {
  allowed: boolean;
  address: string | null;
  network: NetworkIdentity | null;
}

export interface WalletWatchEvent {
  address: string | null;
  network: NetworkIdentity | null;
}

export interface WalletAdapter {
  detect(): Promise<boolean>;
  readSnapshot(): Promise<WalletSnapshot>;
  connect(): Promise<{ address: string; network: NetworkIdentity | null }>;
  signMessage(input: {
    message: string;
    address: string;
    networkPassphrase: string;
  }): Promise<{ signedMessage: string; signerAddress: string }>;
  signTransaction(input: {
    xdr: string;
    address: string;
    networkPassphrase: string;
  }): Promise<{ signedTxXdr: string; signerAddress: string }>;
  watch(onChange: (event: WalletWatchEvent) => void): () => void;
  disconnect(): Promise<{ walletDisconnectConfirmed: boolean }>;
}

export interface WalletChallengeResponse {
  challenge: {
    wallet_address: string;
    nonce: string;
    message: string;
    expires_at: string;
  };
  challenge_ttl_seconds: number;
}

export interface WalletVerifyResponse {
  token: string;
  wallet_address: string;
  expires_at: string;
  token_type: "Bearer";
  expires_in: number;
}
