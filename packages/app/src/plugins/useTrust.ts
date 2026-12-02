import { useSyncExternalStore } from "react";
import { useClient } from "../context.ts";
import { useVaultInfo } from "../queries.ts";
import { createTrustStore, type TrustStore, vaultKey } from "./trust.ts";

const stores = new Map<string, TrustStore>();

function deviceStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The trust store of one vault on this device (one per window). */
export function trustStoreFor(key: string): TrustStore {
  let s = stores.get(key);
  if (!s) {
    s = createTrustStore(key, deviceStorage(), typeof window === "undefined" ? null : window);
    stores.set(key, s);
  }
  return s;
}

/** The open vault's trust store; null until the vault is known. */
export function useTrustStore(): TrustStore | null {
  const client = useClient();
  const info = useVaultInfo().data;
  return info ? trustStoreFor(vaultKey(client.kind, info)) : null;
}

const none = () => () => {};
const empty = {};

/** The enabled hashes, re-rendering on every change (also from other windows). */
export function useTrusted(store: TrustStore | null) {
  return useSyncExternalStore(
    store ? (fn: () => void) => store.subscribe(fn) : none,
    store ? () => store.snapshot() : () => empty,
  );
}
