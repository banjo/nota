import { describe, expect, test } from "vite-plus/test";
import { bootstrap, BOOTSTRAP_SOURCE } from "../src/bootstrap.ts";
import { definePlugin, type Nota } from "../src/index.ts";

type Listener = (e: MessageEvent) => void;

/** A fake Worker global and the host's end of the port. */
function worker() {
  const listeners: Listener[] = [];
  const scope = {
    addEventListener: (_t: "message", fn: Listener) => void listeners.push(fn),
  } as { addEventListener(t: "message", fn: Listener): void; nota?: Nota };
  const ch = new MessageChannel();
  const fromPlugin: unknown[] = [];
  ch.port1.onmessage = (e) => void fromPlugin.push(e.data);
  const connect = () =>
    listeners.forEach((fn) =>
      fn({ data: { nota: "port" }, ports: [ch.port2] } as unknown as MessageEvent),
    );
  const tick = () => new Promise((r) => setTimeout(r, 5));
  return { scope, host: ch.port1, fromPlugin, connect, tick, close: () => ch.port1.close() };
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
    await w.tick();
    expect(w.fromPlugin.at(-1)).toEqual({
      t: "reply",
      id: 1,
      ok: false,
      e: { code: "PermissionDenied", message: "needs notes:write" },
    });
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
