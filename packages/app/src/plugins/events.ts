import type { ChangeEvent, SyncStatus } from "@nota/client";

// Events for plugins (docs/plugins.md, AC13): `change` (notes changed),
// `sync` (the sync state) and `open` (the note on screen). A plugin
// subscribes with nota.events.on, which needs notes:read (api.ts checks
// it). Every plugin has one queue: events that arrive while it waits
// are merged, and it gets at most one event per `interval`, so at most
// 4 a second. Loaded with the engine; it imports nothing but types.

export const EVENT_NAMES = ["change", "sync", "open"] as const;
export type EventName = (typeof EVENT_NAMES)[number];

/** At most one event per plugin in this many milliseconds (4 a second). */
export const EVENT_INTERVAL = 250;

/** Where the events come from: the client, sync, the note on screen. */
export interface EventSources {
  changes(fn: (e: ChangeEvent) => void): () => void;
  sync?(fn: (s: SyncStatus) => void): () => void;
  /** Calls fn with the note on screen whenever it changes (null: none). */
  open?(fn: (path: string | null) => void): () => void;
  /** The note on screen now. */
  current?(): string | null;
}

export interface EventHubOptions {
  sources: EventSources;
  deliver(pluginId: string, name: EventName, data: unknown): void;
  interval?: number;
  now?: () => number;
}

export interface EventHub {
  subscribe(pluginId: string, name: EventName): void;
  /** The plugin stopped: no more events, nothing queued. */
  drop(pluginId: string): void;
  close(): void;
}

const hidden = (p: string) => p.split("/").some((s) => s.startsWith("."));

/** What a plugin gets for a change: visible paths only (empty: anything). */
function changeOf(e: ChangeEvent): { paths: string[] } | null {
  const paths = e.paths.filter((p) => !hidden(p));
  return e.paths.length && !paths.length ? null : { paths };
}

function syncOf(s: SyncStatus) {
  return {
    state: s.state,
    time: s.time,
    conflicts: s.conflicts.length,
    ...(s.error ? { error: s.error } : {}),
  };
}

function merge(name: EventName, prev: unknown, next: unknown): unknown {
  if (name !== "change" || prev === undefined) return next;
  const a = (prev as { paths: string[] }).paths;
  const b = (next as { paths: string[] }).paths;
  // An empty list means "anything", which covers every path.
  return { paths: !a.length || !b.length ? [] : [...new Set([...a, ...b])] };
}

interface Queue {
  pending: Map<EventName, unknown>;
  last: number;
  timer?: ReturnType<typeof setTimeout>;
}

export function createEventHub(o: EventHubOptions): EventHub {
  const interval = o.interval ?? EVENT_INTERVAL;
  const now = o.now ?? Date.now;
  const subs = new Map<string, Set<EventName>>();
  const queues = new Map<string, Queue>();
  let offs: (() => void)[] | null = null;

  function flush(id: string) {
    const q = queues.get(id);
    if (!q) return;
    q.timer = undefined;
    const first = q.pending.entries().next();
    if (first.done) return;
    const [name, data] = first.value;
    q.pending.delete(name);
    q.last = now();
    o.deliver(id, name, data);
    if (q.pending.size) schedule(id, q);
  }

  function schedule(id: string, q: Queue) {
    if (q.timer !== undefined) return;
    q.timer = setTimeout(() => flush(id), Math.max(0, q.last + interval - now()));
  }

  function queue(id: string, name: EventName, data: unknown) {
    let q = queues.get(id);
    if (!q) {
      q = { pending: new Map(), last: -Infinity };
      queues.set(id, q);
    }
    q.pending.set(name, merge(name, q.pending.get(name), data));
    schedule(id, q);
  }

  function emit(name: EventName, data: unknown) {
    if (data === null) return;
    for (const [id, names] of subs) if (names.has(name)) queue(id, name, data);
  }

  function start() {
    if (offs) return;
    const s = o.sources;
    offs = [
      s.changes((e) => emit("change", changeOf(e))),
      s.sync?.((st) => emit("sync", syncOf(st))) ?? (() => {}),
      s.open?.((path) => emit("open", { path })) ?? (() => {}),
    ];
  }

  function stopIfIdle() {
    if (subs.size || !offs) return;
    for (const off of offs) off();
    offs = null;
  }

  return {
    subscribe(id, name) {
      let names = subs.get(id);
      if (!names) {
        names = new Set();
        subs.set(id, names);
      }
      names.add(name);
      start();
      // A new `open` listener learns the note on screen right away.
      if (name === "open") queue(id, "open", { path: o.sources.current?.() ?? null });
    },
    drop(id) {
      subs.delete(id);
      const q = queues.get(id);
      if (q?.timer !== undefined) clearTimeout(q.timer);
      queues.delete(id);
      stopIfIdle();
    },
    close() {
      for (const id of subs.keys()) this.drop(id);
    },
  };
}
