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
  addEventListener(type: "message", fn: (e: MessageEvent) => void): void;
  nota?: unknown;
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

  const api =
    (m: string) =>
    (...a: unknown[]) =>
      call(m, a);
  const nota = Object.freeze({
    apiVersion: 1,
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
        send({ t: "reply", id: d.id, ok: false, e: errorOf(err) });
      }
    }
  };

  scope.addEventListener("message", (e: MessageEvent) => {
    const d = e.data as { nota?: string } | null;
    if (port || d?.nota !== "port" || !e.ports[0]) return;
    port = e.ports[0];
    port.onmessage = onMessage;
    // The plugin's code ran synchronously before the port came: its
    // commands are known now.
    port.postMessage({ t: "ready", commands: [...handlers.keys()] });
    for (const m of queue.splice(0)) port.postMessage(m);
  });
}

/** The bootstrap as the Worker runs it, before the plugin's code. */
export const BOOTSTRAP_SOURCE = `(${bootstrap.toString()})(self);\n`;
