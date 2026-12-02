import { type ApiContext, createPluginApi } from "./api.ts";
import { createEventHub, type EventSources } from "./events.ts";
import { type HostOptions, PluginHost } from "./host.ts";

// The part of plugins that runs code: the host, the sandbox, the
// bootstrap, the notes API and the events. It loads the first time a
// plugin runs (runtime.tsx), as one chunk that imports nothing but types
// from the rest of the app, so the main bundle doesn't change shape for it.

export function createEngine(
  api: ApiContext,
  host: Omit<HostOptions, "handle">,
  events?: EventSources,
): PluginHost {
  let h: PluginHost | null = null;
  const hub = events
    ? createEventHub({ sources: events, deliver: (id, name, data) => h?.emit(id, name, data) })
    : null;
  h = new PluginHost({
    ...host,
    handle: createPluginApi({ ...api, events: hub ?? api.events }),
    onStop: (id) => {
      hub?.drop(id);
      host.onStop?.(id);
    },
  });
  return h;
}
