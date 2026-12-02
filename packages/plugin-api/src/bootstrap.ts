// The runtime in the plugin's Worker: it sets up the global `nota`,
// then the plugin's own code runs after it in the same script. It waits
// for the MessagePort from the sandbox's relay, then tells the host which
// commands the code registered and answers runs of them.
//
// The function must be self-contained (no imports, no outer variables):
// the host sends its source text (BOOTSTRAP_SOURCE) followed by the
// plugin's code, as one blob: script.

/** The Worker's global, as far as the bootstrap uses it. */
interface WorkerScope {
  addEventListener(type: string, fn: (e: MessageEvent) => void): void;
  nota?: unknown;
  /** Its methods are forwarded to the plugin's log (nota.log). */
  console?: unknown;
}

export function bootstrap(scope: WorkerScope) {
  type Pending = { resolve: (v: unknown) => void; reject: (e: unknown) => void };
  const handlers = new Map<string, (ctx: unknown) => unknown>();
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  const pending = new Map<number, Pending>();
  const queue: unknown[] = [];
  let port: MessagePort | null = null;
  let next = 1;

  const send = (msg: unknown) => {
    if (port) port.postMessage(msg);
    else queue.push(msg);
  };
  const fail = (code: string, message: string) =>
    Object.assign(new Error(message), { name: code, code });
  const call = (m: string, a: unknown[]) =>
    new Promise((resolve, reject) => {
      const id = next++;
      pending.set(id, { resolve, reject });
      send({ t: "call", id, m, a });
    });
  const errorOf = (err: unknown) => {
    const e = err as { name?: string; code?: string; message?: string } | null;
    return {
      code: String(e?.code ?? e?.name ?? "Failed"),
      message: String(e?.message ?? err),
    };
  };

  // nota.log: one line per call, in the host's log for this plugin
  // (Settings › Plugins › Log). Strings stay as they are; anything else
  // goes through JSON with a cycle guard, capped per argument.
  const ARG_MAX = 2000;
  const cap = (s: string) => (s.length > ARG_MAX ? `${s.slice(0, ARG_MAX)}…` : s);
  const errText = (e: { name?: unknown; message?: unknown; stack?: unknown }) => {
    const name = typeof e.name === "string" ? e.name : "Error";
    const head = `${name}: ${typeof e.message === "string" ? e.message : ""}`;
    const stack = typeof e.stack === "string" ? e.stack : "";
    // V8 starts the stack with the message; WebKit and Firefox don't.
    return stack.startsWith(head) ? stack : stack ? `${head}\n${stack}` : head;
  };
  const format = (v: unknown): string => {
    if (typeof v === "string") return cap(v);
    if (v instanceof Error) return cap(errText(v));
    if (v === undefined || typeof v === "function" || typeof v === "symbol") return String(v);
    if (typeof v === "bigint") return `${v}n`;
    try {
      const stack: unknown[] = [];
      const s = JSON.stringify(v, function (this: unknown, _k: string, x: unknown) {
        if (typeof x === "bigint") return `${x}n`;
        if (typeof x === "function" || typeof x === "symbol") return String(x);
        if (x instanceof Error) return errText(x);
        if (typeof x !== "object" || x === null) return x;
        while (stack.length && stack[stack.length - 1] !== this) stack.pop();
        if (stack.includes(x)) return "[Circular]";
        stack.push(x);
        return x;
      });
      return cap(s ?? Object.prototype.toString.call(v));
    } catch {
      return cap(Object.prototype.toString.call(v));
    }
  };
  const log = (level: "info" | "warn" | "error", args: unknown[]) => {
    try {
      send({ t: "log", level, text: args.map(format).join(" ") });
    } catch {
      // A log line is never worth a crash.
    }
  };
  const con = scope.console as Record<string, unknown> | undefined;
  if (con && typeof con === "object") {
    const levels = { log: "info", info: "info", debug: "info", warn: "warn", error: "error" };
    for (const [m, level] of Object.entries(levels)) {
      const orig = con[m];
      con[m] = (...a: unknown[]) => {
        log(level as "info", a);
        if (typeof orig === "function") orig.apply(con, a);
      };
    }
  }
  // Uncaught errors still stop the plugin (the relay reports them); the
  // log gets the plugin's stack first. Unhandled rejections only log.
  scope.addEventListener("error", (ev) => {
    const e = ev as unknown as ErrorEvent;
    log("error", [e.error instanceof Error ? e.error : `Uncaught ${e.message}`]);
  });
  scope.addEventListener("unhandledrejection", (ev) => {
    log("error", ["Unhandled rejection:", (ev as unknown as PromiseRejectionEvent).reason]);
  });

  const api =
    (m: string) =>
    (...a: unknown[]) =>
      call(m, a);
  const nota = Object.freeze({
    apiVersion: 1,
    log: Object.freeze({
      info: (...a: unknown[]) => log("info", a),
      warn: (...a: unknown[]) => log("warn", a),
      error: (...a: unknown[]) => log("error", a),
    }),
    command(id: string, run: (ctx: unknown) => unknown) {
      if (typeof id !== "string" || typeof run !== "function")
        throw fail("InvalidArgument", "nota.command(id, run)");
      handlers.set(id, run);
    },
    notes: Object.freeze({
      list: api("notes.list"),
      search: api("notes.search"),
      get: api("notes.get"),
      tags: api("notes.tags"),
      create: api("notes.create"),
      save: api("notes.save"),
      setProperties: api("notes.setProperties"),
      move: api("notes.move"),
    }),
    events: Object.freeze({
      /** Listens for an event; returns the function that stops listening. */
      on(name: string, fn: (data: unknown) => void) {
        if (typeof name !== "string" || typeof fn !== "function")
          throw fail("InvalidArgument", "nota.events.on(name, fn)");
        let set = listeners.get(name);
        if (!set) {
          const s = new Set<(data: unknown) => void>();
          set = s;
          listeners.set(name, s);
          // The app checks the permission; without it nothing arrives.
          call("events.subscribe", [name]).catch((err: unknown) => {
            if (listeners.get(name) === s) listeners.delete(name);
            console.error(`nota.events.on("${name}"):`, (err as Error)?.message ?? err);
          });
        }
        set.add(fn);
        return () => void set.delete(fn);
      },
    }),
    statusBar: Object.freeze({
      set: api("statusBar.set"),
      clear: api("statusBar.clear"),
    }),
    tree: Object.freeze({ decorate: api("tree.decorate") }),
    storage: Object.freeze({ get: api("storage.get"), set: api("storage.set") }),
    panels: Object.freeze({ set: api("panels.set"), clear: api("panels.clear") }),
    editor: Object.freeze({
      selection: api("editor.selection"),
      insert: api("editor.insert"),
      replaceSelection: api("editor.replaceSelection"),
    }),
    ui: Object.freeze({
      pick: api("ui.pick"),
      input: api("ui.input"),
      toast: api("ui.toast"),
      open: api("ui.open"),
    }),
  });
  Object.defineProperty(scope, "nota", { value: nota, enumerable: true });

  const onMessage = async (e: MessageEvent) => {
    const d = e.data as {
      t?: string;
      id?: number;
      ok?: boolean;
      v?: unknown;
      e?: { code: string; message: string };
      cmd?: string;
      ctx?: unknown;
      name?: string;
      data?: unknown;
    } | null;
    // The heartbeat: answered here, before anything of the plugin's. A
    // plugin stuck in a loop never gets here, which is the point.
    if (d?.t === "ping") {
      send({ t: "pong", id: d.id });
      return;
    }
    if (d?.t === "event") {
      for (const fn of Array.from(listeners.get(String(d.name)) ?? [])) {
        try {
          fn(d.data);
        } catch (err) {
          console.error(`nota.events "${d.name}" listener:`, err);
        }
      }
      return;
    }
    if (!d || typeof d.id !== "number") return;
    if (d.t === "reply") {
      const p = pending.get(d.id);
      if (!p) return;
      pending.delete(d.id);
      if (d.ok) p.resolve(d.v);
      else p.reject(fail(d.e?.code ?? "Failed", d.e?.message ?? "failed"));
    } else if (d.t === "run") {
      const run = handlers.get(String(d.cmd));
      if (!run) {
        send({
          t: "reply",
          id: d.id,
          ok: false,
          e: { code: "UnknownCommand", message: `no handler for ${d.cmd}` },
        });
        return;
      }
      try {
        const v = await run(d.ctx ?? {});
        send({ t: "reply", id: d.id, ok: true, v: v === undefined ? null : v });
      } catch (err) {
        log("error", [`Command "${d.cmd}" failed:`, err]);
        send({ t: "reply", id: d.id, ok: false, e: errorOf(err) });
      }
    }
  };

  // The plugin's code runs right after this function, in the same
  // script; the first microtask runs once all of it has.
  const clock = () => (typeof performance === "undefined" ? Date.now() : performance.now());
  const t0 = clock();
  let mainMs: number | undefined;
  queueMicrotask(() => {
    mainMs = clock() - t0;
  });

  scope.addEventListener("message", (e: MessageEvent) => {
    const d = e.data as { nota?: string } | null;
    if (port || d?.nota !== "port" || !e.ports[0]) return;
    port = e.ports[0];
    port.onmessage = onMessage;
    // The plugin's code ran synchronously before the port came: its
    // commands are known now.
    port.postMessage({
      t: "ready",
      commands: [...handlers.keys()],
      ...(mainMs === undefined ? {} : { mainMs }),
    });
    for (const m of queue.splice(0)) port.postMessage(m);
  });
}

/** The bootstrap as the Worker runs it, before the plugin's code. */
export const BOOTSTRAP_SOURCE = `(${bootstrap.toString()})(self);\n`;
