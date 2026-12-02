import type { NotesClient } from "@nota/client";
import type { QueryClient } from "@tanstack/react-query";
import { keys } from "../queries.ts";
import { usePluginStatus } from "./status.ts";

// Stopping running plugins from outside the runtime: Settings › Plugins
// and ⌘K "Plugins: Reload". The runtime registers its host here once
// the engine has loaded; before that nothing runs, so there is nothing
// to stop.

interface Stoppable {
  stop(id: string, reason?: string): void;
  stopAll(reason?: string): void;
}

const hosts = new WeakMap<NotesClient, Stoppable>();

export function setRunningHost(client: NotesClient, host: Stoppable) {
  hosts.set(client, host);
}

/** Stops a plugin (or all), clears its error and reads the plugins again. */
export function reloadPlugins(client: NotesClient, qc: QueryClient, id?: string) {
  const host = hosts.get(client);
  if (id) host?.stop(id, "reloaded");
  else host?.stopAll("reloaded");
  usePluginStatus.getState().clear(id);
  usePluginStatus.setState((s) => ({ reloads: s.reloads + 1 }));
  return qc.invalidateQueries({ queryKey: keys.plugins });
}
