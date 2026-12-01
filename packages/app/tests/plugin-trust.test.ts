import type { PluginInfo } from "@nota/client";
import { describe, expect, test } from "vite-plus/test";
import { createTrustStore, pluginState, TRUST_KEY, vaultKey } from "../src/plugins/trust.ts";
import { SETTING_KEYS } from "../src/settings/keys.ts";

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  } as unknown as Storage & { data: Map<string, string> };
}

const H1 = "a".repeat(64);
const H2 = "b".repeat(64);

function plugin(over: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id: "daily",
    name: "Daily note",
    apiVersion: 1,
    main: "main.js",
    permissions: ["notes:read"],
    contributes: { themes: [], commands: [{ id: "today", title: "Daily note" }] },
    hash: H1,
    dir: ".nota/plugins/daily",
    ...over,
  };
}

describe("plugin trust", () => {
  test("states: off until enabled, on at the hash, changed after, broken with an error", () => {
    expect(pluginState(plugin(), undefined)).toBe("off");
    expect(pluginState(plugin(), H1)).toBe("on");
    expect(pluginState(plugin({ hash: H2 }), H1)).toBe("changed");
    expect(pluginState(plugin({ error: "bad manifest" }), H1)).toBe("broken");
    // A theme-only plugin runs nothing: there is nothing to enable.
    expect(pluginState(plugin({ main: undefined, hash: undefined }), undefined)).toBe("on");
  });

  test("keeps approvals per vault in one localStorage key", () => {
    const storage = fakeStorage();
    const a = createTrustStore(vaultKey("desktop", { dir: "/home/me/Notes" }), storage, null);
    const b = createTrustStore(
      vaultKey("web", { dir: "https://api.example.com/Notes" }),
      storage,
      null,
    );
    a.trust("daily", H1);
    expect(a.state(plugin())).toBe("on");
    // Another vault with the same plugin is not enabled by it.
    expect(b.state(plugin())).toBe("off");
    expect(JSON.parse(storage.data.get(TRUST_KEY)!)).toEqual({
      "desktop:/home/me/Notes": { daily: H1 },
    });
    a.revoke("daily");
    expect(a.state(plugin())).toBe("off");
    expect(JSON.parse(storage.data.get(TRUST_KEY)!)).toEqual({});
  });

  test("follows another window through the storage event", () => {
    const storage = fakeStorage();
    const win = new EventTarget();
    const store = createTrustStore("desktop:/v", storage, win as unknown as Window);
    let calls = 0;
    const off = store.subscribe(() => calls++);
    storage.setItem(TRUST_KEY, JSON.stringify({ "desktop:/v": { daily: H1 } }));
    win.dispatchEvent(Object.assign(new Event("storage"), { key: TRUST_KEY }));
    expect(calls).toBe(1);
    expect(store.get("daily")).toBe(H1);
    off();
    win.dispatchEvent(Object.assign(new Event("storage"), { key: TRUST_KEY }));
    expect(calls).toBe(1);
  });

  test("survives a broken store value", () => {
    const store = createTrustStore("k", fakeStorage({ [TRUST_KEY]: "{nope" }), null);
    expect(store.get("daily")).toBeUndefined();
    store.trust("daily", H1);
    expect(store.get("daily")).toBe(H1);
  });

  test("is never a setting that follows the account", () => {
    expect(SETTING_KEYS.map((k) => k.storage)).not.toContain(TRUST_KEY);
    expect(SETTING_KEYS.map((k) => k.name).join(" ")).not.toMatch(/plugin|trust/);
  });
});
