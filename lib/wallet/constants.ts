export const TESTNET_NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";
export const PUBLIC_NETWORK_PASSPHRASE =
  "Public Global Stellar Network ; September 2015";
export const TESTNET_NETWORK_ID = "TESTNET";

export const CHALLENGE_TTL_SECONDS = 300;
export const SESSION_TTL_SECONDS = 900;
export const SESSION_REFRESH_BUFFER_SECONDS = 30;

export const WALLET_JWT_ISSUER = "crowdsignal-wallet-auth";
export const WALLET_JWT_AUDIENCE = "authenticated";

export const WATCH_POLL_INTERVAL_MS = 2000;
export const NON_INTERACTIVE_WALLET_TIMEOUT_MS = 6000;
export const INTERACTIVE_SIGN_TIMEOUT_MS = 300_000;

export const FREIGHTER_DOCS_URL = "https://docs.varialwallet.com/";
export const FREIGHTER_INSTALL_URL =
  "https://chromewebstore.google.com/detail/freighter/bcacfldlkkdogcmkkibnjlakofdplcbk";

export interface NetworkIdentity {
  network: string;
  networkPassphrase: string;
  isTestnet: boolean;
  label: string;
}

export function isTestnetPassphrase(
  passphrase: string | null | undefined,
): boolean {
  return (
    typeof passphrase === "string" && passphrase === TESTNET_NETWORK_PASSPHRASE
  );
}

export function describeNetwork(
  network: string,
  networkPassphrase: string,
): NetworkIdentity {
  const isTestnet = isTestnetPassphrase(networkPassphrase);
  let label = "Unknown network";
  if (isTestnet) label = "Testnet";
  else if (networkPassphrase === PUBLIC_NETWORK_PASSPHRASE)
    label = "Mainnet (Public)";
  else if (network && network.trim()) label = network;

  return {
    network: network || "",
    networkPassphrase: networkPassphrase || "",
    isTestnet,
    label,
  };
}
