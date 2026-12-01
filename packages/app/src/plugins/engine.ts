import { type ApiContext, createPluginApi } from "./api.ts";
import { type HostOptions, PluginHost } from "./host.ts";

// The part of plugins that runs code: the host, the sandbox, the
// bootstrap and the notes API. It loads the first time a plugin command
// runs (runtime.tsx), as one chunk that imports nothing but types from
// the rest of the app, so the main bundle doesn't change shape for it.

export function createEngine(api: ApiContext, host: Omit<HostOptions, "handle">): PluginHost {
  return new PluginHost({ ...host, handle: createPluginApi(api) });
}
