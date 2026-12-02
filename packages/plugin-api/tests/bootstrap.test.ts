import { describe, expect, test, vi } from "vite-plus/test";
import { bootstrap, BOOTSTRAP_SOURCE } from "../src/bootstrap.ts";
import { definePlugin, type Nota } from "../src/index.ts";

type Listener = (e: MessageEvent) => void;

/** A fake Worker global and the host's end of the port. */
function worker() {
  const listeners: Listener[] = [];
  const others = new Map<string, ((e: unknown) => void)[]>();
  const consoled: unknown[][] = [];
  const scope = {
    addEventListener: (t: string, fn: Listener) => {
      if (t === "message") listeners.push(fn);
      else others.set(t, [...(others.get(t) ?? []), fn as (e: unknown) => void]);
    },
    console: { log: (...a: unknown[]) => void consoled.push(a) } as Record<string, unknown>,
  } as {
    addEventListener(t: string, fn: Listener): void;
    nota?: Nota;
    console: Record<string, unknown>;
  };
  /** Fires a non-message event (error, unhandledrejection) on the fake global. */
  const fire = (type: string, e: unknown) => others.get(type)?.forEach((fn) => fn(e));
  const ch = new MessageChannel();
  const fromPlugin: unknown[] = [];
  ch.port1.onmessage = (e) => void fromPlugin.push(e.data);
  const connect = () =>
    listeners.forEach((fn) =>
      fn({ data: { nota: "port" }, ports: [ch.port2] } as unknown as MessageEvent),
    );
  const tick = () => new Promise((r) => setTimeout(r, 5));
  return {
    scope,
    host: ch.port1,
    fromPlugin,
    connect,
    tick,
    fire,
    consoled,
    close: () => ch.port1.close(),
  };
}

describe("bootstrap", () => {
  test("installs a frozen `nota` and reports the registered commands when the port arrives", async () => {
    const w = worker();
    bootstrap(w.scope);
    const nota = w.scope.nota!;
    expect(Object.isFrozen(nota)).toBe(true);
    expect(Object.isFrozen(nota.notes)).toBe(true);
    nota.command("today", () => "ok");
    w.connect();
    await w.tick();
    expect(w.fromPlugin).toEqual([{ t: "ready", commands: ["today"] }]);
    w.close();
  });

  test("says how long the plugin's top-level code took", async () => {
    const w = worker();
    bootstrap(w.scope);
    const until = Date.now() + 30;
    while (Date.now() < until) {
      // The plugin's code, busy at the top level.
    }
    await Promise.resolve();
    w.connect();
    await w.tick();
    const ready = w.fromPlugin[0] as { t: string; mainMs: number };
    expect(ready.t).toBe("ready");
    expect(ready.mainMs).toBeGreaterThanOrEqual(25);
    w.close();
  });

  test("answers the heartbeat's ping itself; the plugin never sees it", async () => {
    const w = worker();
    bootstrap(w.scope);
    const seen: unknown[] = [];
    w.scope.nota!.events.on("open", (d) => void seen.push(d));
    w.connect();
    await w.tick();
    w.host.postMessage({ t: "ping", id: 3 });
    await w.tick();
    expect(w.fromPlugin).toContainEqual({ t: "pong", id: 3 });
    expect(seen).toEqual([]);
    w.close();
  });

  test("runs a command, makes API calls and resolves them with the host's reply", async () => {
    const w = worker();
    bootstrap(w.scope);
    w.scope.nota!.command("go", async ({ notePath }) => {
      const n = (await w.scope.nota!.notes.get(notePath!)) as unknown as { body: string };
      return n.body.toUpperCase();
    });
    w.connect();
    await w.tick();
    w.host.postMessage({ t: "run", id: 7, cmd: "go", ctx: { notePath: "A.md" } });
    await w.tick();
    expect(w.fromPlugin[1]).toEqual({ t: "call", id: 1, m: "notes.get", a: ["A.md"] });
    w.host.postMessage({ t: "reply", id: 1, ok: true, v: { body: "hi" } });
    await w.tick();
    expect(w.fromPlugin[2]).toEqual({ t: "reply", id: 7, ok: true, v: "HI" });
    w.close();
  });

  test("a rejected call is an Error named after its code; a throwing command replies with it", async () => {
    const w = worker();
    bootstrap(w.scope);
    w.scope.nota!.command("go", async () => {
      await w.scope.nota!.notes.save("A.md", "x");
    });
    w.connect();
    await w.tick();
    w.host.postMessage({ t: "run", id: 1, cmd: "go", ctx: {} });
    await w.tick();
    w.host.postMessage({
      t: "reply",
      id: 1,
      ok: false,
      e: { code: "PermissionDenied", message: "needs notes:write" },
    });
    // The failed command logs a line first; the reply comes after it.
    await vi.waitFor(() =>
      expect(w.fromPlugin.at(-1)).toEqual({
        t: "reply",
        id: 1,
        ok: false,
        e: { code: "PermissionDenied", message: "needs notes:write" },
      }),
    );
    w.close();
  });

  test("an unknown command is answered, not ignored", async () => {
    const w = worker();
    bootstrap(w.scope);
    w.connect();
    await w.tick();
    w.host.postMessage({ t: "run", id: 3, cmd: "nope", ctx: {} });
    await w.tick();
    expect(w.fromPlugin.at(-1)).toMatchObject({ id: 3, ok: false, e: { code: "UnknownCommand" } });
    w.close();
  });

  test("BOOTSTRAP_SOURCE is self-contained and runs against `self`", () => {
    const scope: { addEventListener(): void; nota?: Nota } = { addEventListener() {} };
    // oxlint-disable-next-line typescript/no-implied-eval
    new Function("self", BOOTSTRAP_SOURCE)(scope);
    expect(scope.nota?.apiVersion).toBe(1);
  });

  test("definePlugin hands the global to the setup", () => {
    const g = globalThis as { nota?: unknown };
    const fake = { apiVersion: 1 };
    g.nota = fake;
    let got: unknown;
    definePlugin((n) => (got = n));
    expect(got).toBe(fake);
    delete g.nota;
  });
});

describe("nota.log", () => {
  const logs = (msgs: unknown[]) =>
    msgs.filter((m) => (m as { t: string }).t === "log") as {
      level: string;
      text: string;
    }[];

  test("strings as they are, the rest as JSON, cycles guarded, each argument capped", async () => {
    const w = worker();
    bootstrap(w.scope);
    const nota = w.scope.nota!;
    const a: Record<string, unknown> = { n: 1, list: [1, "two"] };
    a.self = a;
    const shared = { x: 1 };
    nota.log.info("hello", 42, null, undefined, { a: 1 }, [shared, shared]);
    nota.log.warn("cycle", a);
    nota.log.error("big", "x".repeat(5000));
    nota.log.info({ n: 10n, f() {} });
    w.connect();
    await vi.waitFor(() => expect(logs(w.fromPlugin)).toHaveLength(4));
    const l = logs(w.fromPlugin);
    expect(l[0]).toEqual({
      t: "log",
      level: "info",
      text: 'hello 42 null undefined {"a":1} [{"x":1},{"x":1}]',
    });
    expect(l[1]).toMatchObject({
      level: "warn",
      text: 'cycle {"n":1,"list":[1,"two"],"self":"[Circular]"}',
    });
    expect(l[2]!.level).toBe("error");
    expect(l[2]!.text).toBe(`big ${"x".repeat(2000)}…`);
    expect(l[3]!.text).toBe('{"n":"10n","f":"f() {}"}');
    w.close();
  });

  test("an Error logs its stack", async () => {
    const w = worker();
    bootstrap(w.scope);
    const err = new Error("boom");
    w.scope.nota!.log.error("failed:", err);
    w.connect();
    await vi.waitFor(() => expect(logs(w.fromPlugin)).toHaveLength(1));
    const t = logs(w.fromPlugin)[0]!.text;
    expect(t.startsWith("failed: Error: boom")).toBe(true);
    expect(t).toContain("bootstrap.test.ts");
    w.close();
  });

  test("console.* is forwarded to the log and still reaches the real console", async () => {
    const w = worker();
    bootstrap(w.scope);
    const c = w.scope.console as Record<string, (...a: unknown[]) => void>;
    c.log!("a", { b: 1 });
    c.info!("i");
    c.debug!("d");
    c.warn!("w");
    c.error!("e");
    w.connect();
    await vi.waitFor(() => expect(logs(w.fromPlugin)).toHaveLength(5));
    expect(logs(w.fromPlugin).map((m) => `${m.level} ${m.text}`)).toEqual([
      'info a {"b":1}',
      "info i",
      "info d",
      "warn w",
      "error e",
    ]);
    expect(w.consoled).toEqual([["a", { b: 1 }]]);
    w.close();
  });

  test("uncaught errors and unhandled rejections are logged with the plugin's stack", async () => {
    const w = worker();
    bootstrap(w.scope);
    w.connect();
    await w.tick();
    const err = new TypeError("x is not a function");
    w.fire("error", { error: err, message: "Uncaught TypeError: x is not a function" });
    w.fire("error", { error: null, message: "Script error" });
    w.fire("unhandledrejection", { reason: new Error("nope") });
    await vi.waitFor(() => expect(logs(w.fromPlugin)).toHaveLength(3));
    const l = logs(w.fromPlugin);
    expect(l[0]!.level).toBe("error");
    expect(l[0]!.text).toMatch(/^TypeError: x is not a function\n\s+at /);
    expect(l[1]!.text).toBe("Uncaught Script error");
    expect(l[2]!.text).toMatch(/^Unhandled rejection: Error: nope\n/);
    w.close();
  });

  test("a command that throws logs the error with its stack before replying", async () => {
    const w = worker();
    bootstrap(w.scope);
    w.scope.nota!.command("go", () => {
      throw new Error("boom");
    });
    w.connect();
    await w.tick();
    w.host.postMessage({ t: "run", id: 3, cmd: "go", ctx: {} });
    await vi.waitFor(() => expect(w.fromPlugin.at(-1)).toMatchObject({ t: "reply", id: 3 }));
    const l = logs(w.fromPlugin);
    expect(l[0]!.level).toBe("error");
    expect(l[0]!.text).toMatch(/^Command "go" failed: Error: boom\n\s+at /);
    expect(w.fromPlugin.at(-1)).toMatchObject({ t: "reply", id: 3, ok: false });
    w.close();
  });
});
