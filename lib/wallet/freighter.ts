import {
  describeNetwork,
  INTERACTIVE_SIGN_TIMEOUT_MS,
  NON_INTERACTIVE_WALLET_TIMEOUT_MS,
  TESTNET_NETWORK_PASSPHRASE,
  WATCH_POLL_INTERVAL_MS,
  type NetworkIdentity,
} from "./constants";
import { mapWalletError, WalletError } from "./errors";
import { isValidStellarAddress } from "../validation";
import type { WalletAdapter, WalletSnapshot, WalletWatchEvent } from "./types";

interface SdkResult {
  error?: unknown;
}

interface WalletWatchCallbackParams {
  address: string;
  network: string;
  networkPassphrase: string;
  error?: unknown;
}

interface WalletSdkModule {
  isConnected(): Promise<{ isConnected: boolean } & SdkResult>;
  isAllowed(): Promise<{ isAllowed: boolean } & SdkResult>;
  requestAccess(): Promise<{ address: string } & SdkResult>;
  getAddress(): Promise<{ address: string } & SdkResult>;
  getNetwork(): Promise<
    { network: string; networkPassphrase: string } & SdkResult
  >;
  getNetworkDetails(): Promise<
    {
      network: string;
      networkUrl: string;
      networkPassphrase: string;
    } & SdkResult
  >;
  signMessage(
    message: string,
    opts?: { networkPassphrase?: string; address?: string },
  ): Promise<{ signedMessage: unknown; signerAddress: string } & SdkResult>;
  signTransaction(
    xdr: string,
    opts?: { networkPassphrase?: string; address?: string },
  ): Promise<{ signedTxXdr: string; signerAddress: string } & SdkResult>;
  disconnect(): Promise<SdkResult>;
  WatchWalletChanges: new (timeout?: number) => {
    watch(cb: (params: WalletWatchCallbackParams) => void): {
      error?: unknown;
    };
    stop(): void;
  };
}

let sdkModulePromise: Promise<WalletSdkModule> | null = null;

function loadWalletSdk(): Promise<WalletSdkModule> {
  if (typeof window === "undefined") {
    return Promise.reject(
      new WalletError(
        "wallet_not_installed",
        "Freighter wallet integration only runs in a browser.",
      ),
    );
  }
  if (!sdkModulePromise) {
    sdkModulePromise = import("@stellar/varial-sdk").then(
      (mod) => mod as unknown as WalletSdkModule,
    );
  }
  return sdkModulePromise;
}

export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutError: WalletError,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(timeoutError), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function bytesToHex(bytes: Iterable<number>): string {
  return Array.from(bytes, (byte) =>
    Number(byte).toString(16).padStart(2, "0"),
  ).join("");
}

export function normalizeSignedMessage(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (value instanceof Uint8Array) {
    return value.byteLength === 64 ? bytesToHex(value) : null;
  }
  if (Array.isArray(value) && value.every((v) => typeof v === "number")) {
    return value.length === 64 ? bytesToHex(value) : null;
  }
  if (value && typeof value === "object" && "data" in value) {
    const data = (value as { data: unknown }).data;
    if (
      Array.isArray(data) &&
      data.length === 64 &&
      data.every((v) => typeof v === "number")
    ) {
      return bytesToHex(data);
    }
  }
  return null;
}

function networkFromRaw(
  network: string | undefined,
  networkPassphrase: string | undefined,
): NetworkIdentity | null {
  if (!networkPassphrase && !network) return null;
  return describeNetwork(network || "", networkPassphrase || "");
}

async function readNetworkSafe(
  sdk: WalletSdkModule,
): Promise<NetworkIdentity | null> {
  try {
    const res = await withTimeout(
      sdk.getNetworkDetails(),
      NON_INTERACTIVE_WALLET_TIMEOUT_MS,
      new WalletError("rpc_error", "Timed out reading wallet network."),
    );
    if (res.error) return null;
    return networkFromRaw(res.network, res.networkPassphrase);
  } catch {
    return null;
  }
}

export function createFreighterWalletAdapter(): WalletAdapter {
  return {
    async detect(): Promise<boolean> {
      try {
        const sdk = await loadWalletSdk();
        const res = await withTimeout(
          sdk.isConnected(),
          NON_INTERACTIVE_WALLET_TIMEOUT_MS,
          new WalletError(
            "wallet_not_installed",
            "Wallet detection timed out.",
          ),
        );
        return res.isConnected === true && !res.error;
      } catch {
        return false;
      }
    },

    async readSnapshot(): Promise<WalletSnapshot> {
      const sdk = await loadWalletSdk();
      const connected = await withTimeout(
        sdk.isConnected(),
        NON_INTERACTIVE_WALLET_TIMEOUT_MS,
        new WalletError("wallet_not_installed", "Wallet detection timed out."),
      ).catch(() => ({ isConnected: false, error: undefined }));

      if (!connected.isConnected) {
        return { allowed: false, address: null, network: null };
      }

      const allowedRes = await withTimeout(
        sdk.isAllowed(),
        NON_INTERACTIVE_WALLET_TIMEOUT_MS,
        new WalletError("rpc_error", "Timed out checking wallet permissions."),
      );
      if (allowedRes.error) throw mapWalletError(allowedRes.error);

      if (!allowedRes.isAllowed) {
        const network = await readNetworkSafe(sdk);
        return { allowed: false, address: null, network };
      }

      const [addressRes, network] = await Promise.all([
        withTimeout(
          sdk.getAddress(),
          NON_INTERACTIVE_WALLET_TIMEOUT_MS,
          new WalletError("rpc_error", "Timed out reading wallet address."),
        ),
        readNetworkSafe(sdk),
      ]);
      if (addressRes.error) throw mapWalletError(addressRes.error);

      return {
        allowed: true,
        address: addressRes.address ? addressRes.address : null,
        network,
      };
    },

    async connect(): Promise<{
      address: string;
      network: NetworkIdentity | null;
    }> {
      const sdk = await loadWalletSdk();
      const connected = await withTimeout(
        sdk.isConnected(),
        NON_INTERACTIVE_WALLET_TIMEOUT_MS,
        new WalletError("wallet_not_installed"),
      ).catch(() => ({ isConnected: false, error: undefined }));
      if (!connected.isConnected) {
        throw new WalletError(
          "wallet_not_installed",
          "Freighter extension content script is not present on this page.",
        );
      }

      let res: { address: string } & SdkResult;
      try {
        res = await withTimeout(
          sdk.requestAccess(),
          INTERACTIVE_SIGN_TIMEOUT_MS,
          new WalletError(
            "unknown",
            "Wallet connection prompt timed out after 5 minutes. Check for a pending Freighter popup and try again.",
          ),
        );
      } catch (err) {
        throw mapWalletError(err);
      }

      if (res.error) throw mapWalletError(res.error);
      if (!res.address || !isValidStellarAddress(res.address)) {
        throw new WalletError(
          "unknown",
          "Wallet did not return a valid Stellar public key address.",
        );
      }

      const network = await readNetworkSafe(sdk);
      return { address: res.address, network };
    },

    async signMessage(input: {
      message: string;
      address: string;
      networkPassphrase: string;
    }): Promise<{ signedMessage: string; signerAddress: string }> {
      const sdk = await loadWalletSdk();
      let res: { signedMessage: unknown; signerAddress: string } & SdkResult;
      try {
        res = await withTimeout(
          sdk.signMessage(input.message, {
            address: input.address,
            networkPassphrase: input.networkPassphrase,
          }),
          INTERACTIVE_SIGN_TIMEOUT_MS,
          new WalletError(
            "unknown",
            "Message signature prompt timed out after 5 minutes. Check Freighter for a pending request and try again.",
          ),
        );
      } catch (err) {
        throw mapWalletError(err);
      }

      if (res.error) throw mapWalletError(res.error);
      if (res.signerAddress && res.signerAddress !== input.address) {
        throw new WalletError(
          "account_mismatch",
          "Signed by a different wallet account than requested.",
        );
      }
      const signedMessage = normalizeSignedMessage(res.signedMessage);
      if (!signedMessage) {
        throw new WalletError(
          "signature_invalid",
          "Wallet returned an empty or unrecognized signature.",
        );
      }
      return {
        signedMessage,
        signerAddress: res.signerAddress || input.address,
      };
    },

    async signTransaction(input: {
      xdr: string;
      address: string;
      networkPassphrase: string;
    }): Promise<{ signedTxXdr: string; signerAddress: string }> {
      if (
        input.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE ||
        !input.xdr ||
        !input.address
      ) {
        throw new WalletError(
          input.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE
            ? "wrong_network"
            : "unknown",
          input.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE
            ? "Transaction signing is blocked unless target network is Stellar Testnet."
            : "Transaction XDR and signer address are required.",
        );
      }

      const sdk = await loadWalletSdk();

      const liveNetwork = await withTimeout(
        sdk.getNetwork(),
        NON_INTERACTIVE_WALLET_TIMEOUT_MS,
        new WalletError("rpc_error", "Timed out re-checking wallet network."),
      );
      if (liveNetwork.error) throw mapWalletError(liveNetwork.error);
      if (liveNetwork.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE) {
        throw new WalletError(
          "wrong_network",
          "Wallet network changed. Switch Freighter to Stellar Testnet before signing transactions.",
        );
      }

      const liveAddress = await withTimeout(
        sdk.getAddress(),
        NON_INTERACTIVE_WALLET_TIMEOUT_MS,
        new WalletError("rpc_error", "Timed out re-checking wallet account."),
      );
      if (liveAddress.error) throw mapWalletError(liveAddress.error);
      if (liveAddress.address !== input.address) {
        throw new WalletError(
          "account_mismatch",
          "Wallet account changed since signing was requested.",
        );
      }

      let res: { signedTxXdr: string; signerAddress: string } & SdkResult;
      try {
        res = await withTimeout(
          sdk.signTransaction(input.xdr, {
            address: input.address,
            networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
          }),
          INTERACTIVE_SIGN_TIMEOUT_MS,
          new WalletError(
            "unknown",
            "Transaction signature prompt timed out after 5 minutes.",
          ),
        );
      } catch (err) {
        throw mapWalletError(err);
      }

      if (res.error) throw mapWalletError(res.error);
      if (!res.signedTxXdr || typeof res.signedTxXdr !== "string") {
        throw new WalletError(
          "unknown",
          "Wallet returned an empty signed transaction.",
        );
      }
      return {
        signedTxXdr: res.signedTxXdr,
        signerAddress: res.signerAddress || input.address,
      };
    },

    watch(onChange: (event: WalletWatchEvent) => void): () => void {
      if (typeof window === "undefined") return () => {};
      let disposed = false;
      let instance: {
        watch(cb: (params: WalletWatchCallbackParams) => void): {
          error?: unknown;
        };
        stop(): void;
      } | null = null;
      let lastKey: string | null = null;

      void loadWalletSdk().then((sdk) => {
        if (disposed) return;
        instance = new sdk.WatchWalletChanges(WATCH_POLL_INTERVAL_MS);
        const watched = instance.watch((params) => {
          if (params.error) return;
          const key = `${params.address || ""}|${params.network || ""}|${params.networkPassphrase || ""}`;
          if (key === lastKey) return;
          lastKey = key;
          onChange({
            address: params.address ? params.address : null,
            network: networkFromRaw(params.network, params.networkPassphrase),
          });
        });
        if (watched.error) {
          instance.stop();
          instance = null;
        }
      });

      return () => {
        disposed = true;
        if (instance) instance.stop();
      };
    },

    async disconnect(): Promise<{ walletDisconnectConfirmed: boolean }> {
      try {
        const sdk = await loadWalletSdk();
        const res = await withTimeout(
          sdk.disconnect(),
          4000,
          new WalletError(
            "rpc_error",
            "Wallet disconnect confirmation timed out.",
          ),
        );
        return { walletDisconnectConfirmed: !res.error };
      } catch {
        return { walletDisconnectConfirmed: false };
      }
    },
  };
}
