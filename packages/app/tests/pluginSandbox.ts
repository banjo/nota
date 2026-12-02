import type { SandboxFactory } from "../src/plugins/host.ts";

// A stand-in for the iframe + Worker sandbox in tests (node has no
// sandboxed frames): it runs the bootstrap and the plugin's code in this
// process, with the Worker's global faked, over a real MessageChannel.
// Only the transport is fake; the bootstrap, RPC and host are the real
// ones.

export interface FakeSandboxes {
  factory: SandboxFactory;
  /** How many sandboxes were made. */
  made: number;
  /** How many are alive. */
  alive: number;
  /** Crashes the newest sandbox as a Worker error would. */
  crash(message: string): void;
}

export function fakeSandboxes(): FakeSandboxes {
  const state: FakeSandboxes = {
    made: 0,
    alive: 0,
    crash: () => {},
    factory: (code, _opts, onFail) => {
      state.made++;
      state.alive++;
      const ch = new MessageChannel();
      const listeners: ((e: { data: unknown; ports: MessagePort[] }) => void)[] = [];
      const quiet = () => {};
      const scope = {
        addEventListener: (t: string, fn: (e: { data: unknown; ports: MessagePort[] }) => void) => {
          if (t === "message") listeners.push(fn);
        },
        // The Worker's own console: the bootstrap forwards it to the log.
        console: { log: quiet, info: quiet, debug: quiet, warn: quiet, error: quiet },
      };
      let dead = false;
      const destroy = () => {
        if (dead) return;
        dead = true;
        state.alive--;
        ch.port1.close();
        ch.port2.close();
      };
      const fail = (message: string) => {
        if (dead) return;
        destroy();
        onFail(message);
      };
      state.crash = fail;
      try {
        // Sloppy-mode `with`, so the plugin's bare `nota` resolves on the
        // fake global as it does on a Worker's.
        // oxlint-disable-next-line typescript/no-implied-eval
        new Function("self", `with (self) {\n${code}\n}`)(scope);
        for (const fn of listeners) fn({ data: { nota: "port" }, ports: [ch.port2] });
      } catch (err) {
        queueMicrotask(() => fail(String((err as Error)?.message ?? err)));
      }
      return { port: ch.port1, destroy };
    },
  };
  return state;
}
