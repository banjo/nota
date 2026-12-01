import type { NotesClient, PluginInfo, VaultInfo } from "@nota/client";

// Which plugins are enabled, per device (docs/plugins.md). Stored in
// localStorage only, never in the settings that follow the account
// (SETTING_KEYS) and never in the vault, which syncs: a plugin that
// arrives through sync is off until it is enabled on this device.
//
//   localStorage["nota:plugins:trust"] = { [vaultKey]: { [pluginId]: hash } }
//
// The hash pins the plugin's files; when they change the plugin is off
// again ("changed") until it is enabled once more.

export const TRUST_KEY = "nota:plugins:trust";

/** off: never enabled here; changed: enabled, but its files changed since. */
export type PluginState = "off" | "on" | "changed" | "broken";

type TrustMap = Record<string, Record<string, string>>;

/**
 * The vault's key in the store: the resolved vault folder on the
 * desktop, the API origin and vault name on the web. A vault that moves
 * or is renamed has its plugins off again (the safe way round).
 */
export function vaultKey(kind: NotesClient["kind"], info: Pick<VaultInfo, "dir">): string {
  return `${kind}:${info.dir}`;
}

/** The state of a plugin given the hash enabled for it (if any). */
export function pluginState(p: PluginInfo, enabled: string | undefined): PluginState {
  if (p.error) return "broken";
  // Nothing to run (themes only): nothing to enable.
  if (!p.main || !p.hash) return "on";
  if (!enabled) return "off";
  return enabled === p.hash ? "on" : "changed";
}

function read(storage: Storage | null): TrustMap {
  try {
    const v = JSON.parse(storage?.getItem(TRUST_KEY) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as TrustMap) : {};
  } catch {
    return {};
  }
}

export interface TrustStore {
  /** The hash enabled for a plugin of this vault, if any. */
  get(id: string): string | undefined;
  state(p: PluginInfo): PluginState;
  /** Enables a plugin at this hash. */
  trust(id: string, hash: string): void;
  /** Disables it. */
  revoke(id: string): void;
  /** Called after any change, also from another window. Returns the unsubscribe. */
  subscribe(fn: () => void): () => void;
  /** A snapshot that changes identity on every change (useSyncExternalStore). */
  snapshot(): Readonly<Record<string, string>>;
}

export function createTrustStore(
  key: string,
  storage: Storage | null,
  win: Pick<Window, "addEventListener" | "removeEventListener"> | null,
): TrustStore {
  const listeners = new Set<() => void>();
  let snap: Readonly<Record<string, string>> = { ...read(storage)[key] };
  const changed = () => {
    snap = { ...read(storage)[key] };
    for (const fn of listeners) fn();
  };
  const write = (f: (m: Record<string, string>) => void) => {
    const all = read(storage);
    const mine = { ...all[key] };
    f(mine);
    if (Object.keys(mine).length) all[key] = mine;
    else delete all[key];
    try {
      storage?.setItem(TRUST_KEY, JSON.stringify(all));
    } catch {
      // Storage full or off: the change lasts this window.
    }
    changed();
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === TRUST_KEY || e.key === null) changed();
  };
  return {
    get: (id) => snap[id],
    state: (p) => pluginState(p, snap[p.id]),
    trust: (id, hash) => write((m) => (m[id] = hash)),
    revoke: (id) => write((m) => delete m[id]),
    snapshot: () => snap,
    subscribe(fn) {
      if (!listeners.size) win?.addEventListener("storage", onStorage as EventListener);
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
        if (!listeners.size) win?.removeEventListener("storage", onStorage as EventListener);
      };
    },
  };
}
