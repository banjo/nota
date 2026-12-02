import { type ApiContext, createPluginApi } from "./api.ts";
import { createEventHub, type EventSources } from "./events.ts";
import { type HostOptions, PluginHost } from "./host.ts";
import { createSurfaces, type LiveSink } from "./surfaces.ts";

// The part of plugins that runs code: the host, the sandbox, the
// bootstrap, the notes API, the events and what plugins show. It loads
// the first time a plugin runs (runtime.tsx), as one chunk that imports
// nothing but types from the rest of the app, so the main bundle doesn't
// change shape for it.

export interface EngineParts {
  /** Where events come from; without it there are none. */
  events?: EventSources;
  /** Where status bar items, decorations and panels go (live.tsx). */
  sink?: LiveSink;
}

/** The sink, with each call timed on the main thread. */
export function timed(sink: LiveSink, report: (id: string, ms: number) => void): LiveSink {
  const time = (id: string, fn: () => void) => {
    const t = performance.now();
    try {
      fn();
    } finally {
      report(id, performance.now() - t);
    }
  };
  return {
    status: (p, items) => time(p.id, () => sink.status(p, items)),
    decorations: (p, map) => time(p.id, () => sink.decorations(p, map)),
    panels: (p, panels) => time(p.id, () => sink.panels(p, panels)),
  };
}

export function createEngine(
  api: ApiContext,
  host: Omit<HostOptions, "handle">,
  parts: EngineParts = {},
): PluginHost {
  let h: PluginHost | null = null;
  const hub = parts.events
    ? createEventHub({
        sources: parts.events,
        deliver: (id, name, data) => h?.emit(id, name, data),
      })
    : null;
  // What the app does on the main thread for a plugin's items is timed
  // (meter.ts, "Slows down the app").
  const sink = parts.sink ? timed(parts.sink, (id, ms) => h?.measureApply(id, ms)) : null;
  const surfaces = sink ? createSurfaces(sink) : api.surfaces;
  h = new PluginHost({
    ...host,
    handle: createPluginApi({ ...api, events: hub ?? api.events, surfaces }),
    onStop: (id) => {
      hub?.drop(id);
      surfaces?.drop(id);
      host.onStop?.(id);
    },
  });
  return h;
}
