import type { HostToPlugin, PluginToHost } from "@nota/plugin-api/protocol";

// The host's end of the channel to one plugin (docs/plugins.md): calls
// from the plugin go to `handle` (which checks permissions), and the
// host runs the plugin's commands. Every call from the plugin is rate
// limited and size capped; a plugin that leaves a run unanswered for
// `timeout` while it is not waiting on the app (a pick the user is
// looking at) counts as hung.

/** An error a call rejects with in the plugin; `code` becomes its name there. */
export class PluginError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "PluginError";
    this.code = code;
  }
}

/** The part of MessagePort the RPC uses, so tests can fake it. */
export interface PortLike {
  postMessage(msg: unknown): void;
  onmessage: ((e: MessageEvent) => void) | null;
  close?(): void;
}

export interface RpcOptions {
  /** Answers a call of the plugin; throw a PluginError to reject it. */
  handle(method: string, args: unknown[]): Promise<unknown>;
  /** The plugin hung, sent garbage or flooded: the host stops it. */
  onFatal(error: PluginError): void;
  /** The plugin's code ran (in `mainMs`) and registered these commands. */
  onReady?(commands: string[], mainMs?: number): void;
  /** The plugin made an API call (counted, even when refused). */
  onCall?(method: string): void;
  /** A line for the plugin's log: its own, or a call the app refused. */
  onLog?(level: string, text: string): void;
  /** The plugin answered a ping (heartbeat.ts). */
  onPong?(): void;
  timeout?: number;
  /** Calls per second. */
  rate?: number;
  /** Bytes of JSON per message. */
  maxPayload?: number;
  now?: () => number;
}

export interface Rpc {
  /** Runs a command; resolves with what the handler returned. */
  run(cmd: string, ctx: { notePath?: string }): Promise<unknown>;
  /** Tells the plugin about an event it listens for. */
  emit(name: string, data: unknown): void;
  /** Asks the plugin to answer (heartbeat.ts); the answer goes to onPong. */
  ping(): void;
  /** Fails every open run and stops listening. */
  close(reason: string): void;
}

export const RPC_TIMEOUT = 10_000;
export const RPC_RATE = 200;
export const RPC_MAX_PAYLOAD = 1 << 20;

const size = (v: unknown) => {
  try {
    return JSON.stringify(v ?? null).length;
  } catch {
    return Infinity;
  }
};

export function createRpc(port: PortLike, o: RpcOptions): Rpc {
  const timeout = o.timeout ?? RPC_TIMEOUT;
  const rate = o.rate ?? RPC_RATE;
  const maxPayload = o.maxPayload ?? RPC_MAX_PAYLOAD;
  const now = o.now ?? Date.now;
  const runs = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
  let next = 1;
  let waiting = 0; // calls of the plugin the host has not answered yet
  let lastSeen = now();
  let windowStart = now();
  let windowCalls = 0;
  let closed = false;
  let watchdog: ReturnType<typeof setInterval> | null = null;

  const post = (msg: HostToPlugin) => {
    if (!closed) port.postMessage(msg);
  };
  const fatal = (code: string, message: string) => {
    if (closed) return;
    const err = new PluginError(code, message);
    close(message);
    o.onFatal(err);
  };
  const tick = () => {
    if (runs.size && !waiting && now() - lastSeen > timeout)
      fatal("Timeout", `did not answer within ${Math.round(timeout / 1000)} s`);
  };
  const watch = () => {
    if (!watchdog && runs.size) watchdog = setInterval(tick, Math.min(1000, timeout / 4));
    if (watchdog && !runs.size) {
      clearInterval(watchdog);
      watchdog = null;
    }
  };

  async function onCall(id: number, m: string, a: unknown[]) {
    o.onCall?.(m);
    const t = now();
    if (t - windowStart >= 1000) {
      windowStart = t;
      windowCalls = 0;
    }
    if (++windowCalls > rate) {
      post({ t: "reply", id, ok: false, e: { code: "RateLimited", message: "too many calls" } });
      o.onLog?.("warn", `${m}: RateLimited: too many calls`);
      return;
    }
    waiting++;
    try {
      const v = await o.handle(m, a);
      if (size(v) > maxPayload) throw new PluginError("TooLarge", "the result is larger than 1 MB");
      post({ t: "reply", id, ok: true, v: v === undefined ? null : v });
    } catch (err) {
      const e =
        err instanceof PluginError
          ? { code: err.code, message: err.message }
          : { code: "Failed", message: String((err as Error)?.message ?? err) };
      post({ t: "reply", id, ok: false, e });
      o.onLog?.("warn", `${m}: ${e.code}: ${e.message}`);
    } finally {
      waiting--;
      lastSeen = now();
    }
  }

  port.onmessage = (e) => {
    if (closed) return;
    lastSeen = now();
    const d = e.data as PluginToHost | null;
    if (!d || typeof d !== "object")
      return fatal("Failed", "sent a message the app does not understand");
    if (size(d) > maxPayload) {
      if (d.t === "call" && typeof d.id === "number")
        post({
          t: "reply",
          id: d.id,
          ok: false,
          e: { code: "TooLarge", message: "the call is larger than 1 MB" },
        });
      return;
    }
    switch (d.t) {
      case "log":
        o.onLog?.(String(d.level), typeof d.text === "string" ? d.text : String(d.text));
        return;
      case "pong":
        o.onPong?.();
        return;
      case "ready":
        o.onReady?.(
          Array.isArray(d.commands) ? d.commands.map(String) : [],
          typeof d.mainMs === "number" && Number.isFinite(d.mainMs) ? d.mainMs : undefined,
        );
        return;
      case "call":
        if (typeof d.id !== "number" || typeof d.m !== "string" || !Array.isArray(d.a))
          return fatal("Failed", "sent a malformed call");
        void onCall(d.id, d.m, d.a);
        return;
      case "reply": {
        const r = runs.get(d.id);
        if (!r) return;
        runs.delete(d.id);
        watch();
        if (d.ok) r.resolve(d.v ?? null);
        else
          r.reject(
            new PluginError(String(d.e?.code ?? "Failed"), String(d.e?.message ?? "failed")),
          );
        return;
      }
      default:
        return fatal("Failed", "sent a message the app does not understand");
    }
  };

  function close(reason: string) {
    if (closed) return;
    closed = true;
    if (watchdog) clearInterval(watchdog);
    watchdog = null;
    port.onmessage = null;
    for (const r of runs.values()) r.reject(new PluginError("Stopped", reason));
    runs.clear();
  }

  return {
    run(cmd, ctx) {
      if (closed) return Promise.reject(new PluginError("Stopped", "the plugin is not running"));
      const id = next++;
      lastSeen = now();
      return new Promise((resolve, reject) => {
        runs.set(id, { resolve, reject });
        watch();
        post({ t: "run", id, cmd, ctx });
      });
    },
    emit(name, data) {
      post({ t: "event", name, data });
    },
    ping() {
      post({ t: "ping", id: next++ });
    },
    close,
  };
}
