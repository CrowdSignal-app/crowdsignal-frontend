"use client";

import { useCallback, useSyncExternalStore } from "react";
import { readStorage, removeStorage, writeStorage } from "@/lib/local-drafts";

const STORAGE_EVENT = "crowdsignal:storage-update";

export function writeStorageAndNotify(
  key: string,
  value: string,
  kind: "local" | "session" = "local",
): boolean {
  const ok = writeStorage(key, value, kind);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(STORAGE_EVENT, { detail: { key, kind } }),
    );
  }
  return ok;
}

export function removeStorageAndNotify(
  key: string,
  kind: "local" | "session" = "local",
): void {
  removeStorage(key, kind);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(STORAGE_EVENT, { detail: { key, kind } }),
    );
  }
}

export function subscribeStorageUpdates(onStoreChange: () => void): () => void {
  const onNative = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith("crowdsignal.")) {
      onStoreChange();
    }
  };
  window.addEventListener(STORAGE_EVENT, onStoreChange);
  window.addEventListener("storage", onNative);
  return () => {
    window.removeEventListener(STORAGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onNative);
  };
}

export function useStorageValue(
  key: string,
  kind: "local" | "session" = "local",
): string | null {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const onCustom = (event: Event) => {
        const detail = (event as CustomEvent<{ key: string; kind: string }>)
          .detail;
        if (!detail || (detail.key === key && detail.kind === kind)) {
          onStoreChange();
        }
      };
      const onNative = (event: StorageEvent) => {
        if (event.key === null || event.key === key) onStoreChange();
      };
      window.addEventListener(STORAGE_EVENT, onCustom);
      window.addEventListener("storage", onNative);
      return () => {
        window.removeEventListener(STORAGE_EVENT, onCustom);
        window.removeEventListener("storage", onNative);
      };
    },
    [key, kind],
  );

  return useSyncExternalStore(
    subscribe,
    () => readStorage(key, kind),
    () => null,
  );
}
