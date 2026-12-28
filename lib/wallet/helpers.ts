import { SESSION_REFRESH_BUFFER_SECONDS } from "./constants";
import type { WalletState } from "./types";

export function getSessionExpiryDelayMs(
  expiresAt: string,
  nowMs: number = Date.now(),
): number {
  const expiresMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiresMs)) return 0;
  return Math.max(0, expiresMs - nowMs - SESSION_REFRESH_BUFFER_SECONDS * 1000);
}

export function isWalletReadyForTestnetActions(state: WalletState): boolean {
  return (
    state.status === "connected" &&
    state.address !== null &&
    state.network?.isTestnet === true
  );
}

export function sessionStatusLabel(
  status: WalletState["session"]["status"],
): string {
  switch (status) {
    case "none":
      return "Not signed in";
    case "verifying":
      return "Verifying…";
    case "verified":
      return "Verified (wallet session active)";
    case "expired":
      return "Session expired";
    case "error":
      return "Verification failed";
  }
}
