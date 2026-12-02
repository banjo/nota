import type { PluginInfo } from "@nota/client";
import { describe, expect, test, vi } from "vite-plus/test";
import { PluginHost } from "../src/plugins/host.ts";
import { createRpc, PluginError, type PortLike } from "../src/plugins/rpc.ts";
import { sandboxCsp } from "../src/plugins/sandbox.ts";
import { fakeSandboxes } from "./pluginSandbox.ts";

const H = "a".repeat(64);

function plugin(id = "daily", over: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id,
    name: `Plugin ${id}`,
    apiVersion: 1,
    main: "main.js",
    permissions: ["notes:read"],
    contributes: { themes: [], commands: [{ id: "go", title: "Go" }] },
    hash: H,
    dir: `.nota/plugins/${id}`,
    ...over,
  };
}

function setup(codes: Record<string, string>, opts: { timeout?: number; rate?: number } = {}) {
  const sandboxes = fakeSandboxes();
  const trust = new Map<string, string>(Object.keys(codes).map((id) => [id, H]));
  const errors: string[] = [];
  const handle = vi.fn(async (_p: PluginInfo, m: string, a: unknown[]) => {
    if (m === "notes.get") return { path: a[0], body: "hi" };
    if (m === "ui.toast") return null;
    throw new PluginError("UnknownMethod", m);
  });
  const pluginCode = vi.fn(async (id: string) => {
    if (!(id in codes)) throw new Error("not found");
    return { hash: H, code: codes[id]! };
  });
  const host = new PluginHost({
    client: { pluginCode },
    trusted: (id) => trust.get(id),
    handle,
    onError: (p, message) => errors.push(`${p.id}: ${message}`),
    sandbox: sandboxes.factory,
    timeout: opts.timeout ?? 200,
    rate: opts.rate,
  });
  return { host, sandboxes, trust, errors, handle, pluginCode };
}

describe("PluginHost", () => {
  test("creates nothing until a command runs, then boots once", async () => {
    const t = setup({ daily: `nota.command("go", async ({ notePath }) => "ran on " + notePath);` });
    expect(t.sandboxes.made).toBe(0);
    expect(t.pluginCode).not.toHaveBeenCalled();
    await expect(t.host.run(plugin(), "go", { notePath: "A.md" })).resolves.toBe("ran on A.md");
    await expect(t.host.run(plugin(), "go", { notePath: "B.md" })).resolves.toBe("ran on B.md");
    expect(t.sandboxes.made).toBe(1);
    expect(t.host.isRunning("daily")).toBe(true);
  });

  test("runs nothing whose hash is not the enabled one", async () => {
    const t = setup({ daily: `nota.command("go", () => 1);` });
    t.trust.set("daily", "b".repeat(64));
    await expect(t.host.run(plugin(), "go", {})).rejects.toMatchObject({ code: "NotEnabled" });
    t.trust.delete("daily");
    await expect(t.host.run(plugin(), "go", {})).rejects.toMatchObject({ code: "NotEnabled" });
    expect(t.sandboxes.made).toBe(0);
  });

  test("API calls go through the host's handler, which knows a command runs", async () => {
    const t = setup({
      daily: `nota.command("go", async () => { const n = await nota.notes.get("A.md"); return n.body; });`,
    });
    await expect(t.host.run(plugin(), "go", { notePath: "A.md" })).resolves.toBe("hi");
    expect(t.handle).toHaveBeenCalledWith(
      expect.objectContaining({ id: "daily" }),
      "notes.get",
      ["A.md"],
      {
        active: true,
        notePath: "A.md",
      },
    );
  });

  test("a command that throws stops the plugin and reports it; the next run boots it again", async () => {
    const t = setup({ daily: `nota.command("go", () => { throw new Error("boom"); });` });
    await expect(t.host.run(plugin(), "go", {})).rejects.toThrow("boom");
    expect(t.errors).toEqual(["daily: go: boom"]);
    expect(t.host.isRunning("daily")).toBe(false);
    expect(t.sandboxes.alive).toBe(0);
    await expect(t.host.run(plugin(), "go", {})).rejects.toThrow("boom");
    expect(t.sandboxes.made).toBe(2);
  });

  test("a command that never answers is stopped after the timeout", async () => {
    const t = setup({ daily: `nota.command("go", () => new Promise(() => {}));` }, { timeout: 60 });
    await expect(t.host.run(plugin(), "go", {})).rejects.toMatchObject({ code: "Stopped" });
    expect(t.errors[0]).toMatch(/daily: did not answer/);
    expect(t.sandboxes.alive).toBe(0);
  });

  test("code that throws while loading never starts and is reported", async () => {
    const t = setup({ daily: `throw new Error("bad code");` });
    await expect(t.host.run(plugin(), "go", {})).rejects.toThrow("bad code");
    expect(t.errors).toEqual(["daily: bad code"]);
    expect(t.host.isRunning("daily")).toBe(false);
  });

  test("a crash of one plugin leaves the others running", async () => {
    const t = setup({
      a: `nota.command("go", () => "a");`,
      b: `nota.command("go", () => "b");`,
    });
    await t.host.run(plugin("a"), "go", {});
    await t.host.run(plugin("b"), "go", {});
    t.sandboxes.crash("the plugin crashed");
    expect(t.errors).toEqual(["b: the plugin crashed"]);
    expect(t.host.isRunning("b")).toBe(false);
    await expect(t.host.run(plugin("a"), "go", {})).resolves.toBe("a");
  });

  test("sync stops a plugin whose hash changed or that was disabled", async () => {
    const t = setup({
      a: `nota.command("go", () => "a");`,
      b: `nota.command("go", () => "b");`,
      c: `nota.command("go", () => "c");`,
    });
    for (const id of ["a", "b", "c"]) await t.host.run(plugin(id), "go", {});
    t.trust.delete("b");
    t.host.sync([plugin("a", { hash: "c".repeat(64) }), plugin("b"), plugin("c")]);
    expect(t.host.isRunning("a")).toBe(false);
    expect(t.host.isRunning("b")).toBe(false);
    expect(t.host.isRunning("c")).toBe(true);
    t.host.sync([]);
    expect(t.host.isRunning("c")).toBe(false);
    expect(t.sandboxes.alive).toBe(0);
    expect(t.errors).toEqual([]);
  });

  test("calls over the rate limit are refused, and the plugin keeps running", async () => {
    const t = setup(
      {
        daily: `nota.command("go", async () => {
          const r = await Promise.allSettled(Array.from({ length: 8 }, () => nota.ui.toast("x")));
          return r.filter((x) => x.status === "rejected").map((x) => x.reason.name);
        });`,
      },
      { rate: 5 },
    );
    await expect(t.host.run(plugin(), "go", {})).resolves.toEqual([
      "RateLimited",
      "RateLimited",
      "RateLimited",
    ]);
  });
});

/** A port pair in this process, to drive the RPC by hand. */
function ports() {
  const toPlugin: unknown[] = [];
  const port: PortLike & { send(m: unknown): void } = {
    onmessage: null,
    postMessage: (m) => void toPlugin.push(m),
    send(m) {
      this.onmessage?.({ data: m } as MessageEvent);
    },
  };
  return { port, toPlugin };
}

describe("createRpc", () => {
  test("answers calls with the handler's value or its error code", async () => {
    const { port, toPlugin } = ports();
    createRpc(port, {
      handle: async (m) => {
        if (m === "ok") return { a: 1 };
        throw new PluginError("PermissionDenied", "needs notes:read");
      },
      onFatal: () => {},
    });
    port.send({ t: "call", id: 1, m: "ok", a: [] });
    port.send({ t: "call", id: 2, m: "no", a: [] });
    await new Promise((r) => setTimeout(r, 0));
    expect(toPlugin).toEqual([
      { t: "reply", id: 1, ok: true, v: { a: 1 } },
      {
        t: "reply",
        id: 2,
        ok: false,
        e: { code: "PermissionDenied", message: "needs notes:read" },
      },
    ]);
  });

  test("refuses a call larger than the cap, and a result too", async () => {
    const { port, toPlugin } = ports();
    createRpc(port, { handle: async () => "x".repeat(200), onFatal: () => {}, maxPayload: 100 });
    port.send({ t: "call", id: 1, m: "m", a: ["y".repeat(200)] });
    port.send({ t: "call", id: 2, m: "m", a: [] });
    await new Promise((r) => setTimeout(r, 0));
    expect(toPlugin).toMatchObject([
      { id: 1, ok: false, e: { code: "TooLarge" } },
      { id: 2, ok: false, e: { code: "TooLarge" } },
    ]);
  });

  test("garbage from the plugin is fatal, and open runs fail", async () => {
    const { port } = ports();
    const onFatal = vi.fn();
    const rpc = createRpc(port, { handle: async () => null, onFatal });
    const run = rpc.run("go", {});
    port.send("nonsense");
    await expect(run).rejects.toMatchObject({ code: "Stopped" });
    expect(onFatal).toHaveBeenCalledOnce();
  });

  test("a pick the user is looking at does not count as a hang", async () => {
    const { port } = ports();
    const onFatal = vi.fn();
    let answer!: (v: unknown) => void;
    const rpc = createRpc(port, {
      handle: () => new Promise((r) => (answer = r)),
      onFatal,
      timeout: 40,
    });
    const run = rpc.run("go", {});
    port.send({ t: "call", id: 1, m: "ui.pick", a: [] });
    await new Promise((r) => setTimeout(r, 120));
    expect(onFatal).not.toHaveBeenCalled();
    answer("x");
    await new Promise((r) => setTimeout(r, 0));
    port.send({ t: "reply", id: 1, ok: true, v: "done" });
    await expect(run).resolves.toBe("done");
  });
});

describe("network (AC18)", () => {
  test("only a plugin with `network` gets a sandbox that may connect (https only)", async () => {
    const t = setup({ a: `nota.command("go", () => 1);`, b: `nota.command("go", () => 1);` });
    const made: boolean[] = [];
    const factory = t.sandboxes.factory;
    t.sandboxes.factory = (code, opts, onFail) => (
      made.push(opts.network),
      factory(code, opts, onFail)
    );
    const host = new PluginHost({
      client: { pluginCode: t.pluginCode },
      trusted: () => H,
      handle: t.handle,
      onError: () => {},
      sandbox: (c, o, f) => t.sandboxes.factory(c, o, f),
    });
    await host.run(plugin("a", { permissions: ["notes:read"] }), "go", {});
    await host.run(plugin("b", { permissions: ["network"] }), "go", {});
    expect(made).toEqual([false, true]);
    expect(sandboxCsp({ nonce: "n", network: false })).toContain("connect-src 'none'");
    expect(sandboxCsp({ nonce: "n", network: true })).toContain("connect-src https:");
    expect(sandboxCsp({ nonce: "n", network: true })).not.toMatch(
      /connect-src[^;]*(http:|\*|'self')/,
    );
  });
});
