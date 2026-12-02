import type { PluginInfo } from "@nota/client";
import { bad, obj, optStr, str } from "./args.ts";
import { PluginError } from "./rpc.ts";

// What a running plugin shows in the app (docs/plugins.md): status bar
// items. The API's calls are checked here and kept per plugin; `sink` (live.tsx, in the main bundle) puts them
// into the contribution registry. When a plugin stops, all of it goes.
// Loaded with the engine; it imports nothing but types from the app.

export const STATUS_MAX = 3;
export const STATUS_TEXT_MAX = 40;

export interface StatusItemSpec {
  id: string;
  text: string;
  tooltip?: string;
  /** One of the plugin's own commands (its manifest id). */
  command?: string;
}

/** Where the contributions go: the registry, through live.tsx. */
export interface LiveSink {
  status(plugin: PluginInfo, items: StatusItemSpec[]): void;
}

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

function id(v: unknown, name = "id"): string {
  const s = str(v, name, 40);
  if (!ID.test(s)) throw bad(`${name} "${s}": use lowercase letters, digits and dashes`);
  return s;
}

function statusItem(v: unknown, plugin: PluginInfo): StatusItemSpec {
  const o = obj(v, "item");
  const text = str(o.text, "text", STATUS_TEXT_MAX);
  const command = optStr(o.command, "command", 80);
  if (command !== undefined && !(plugin.contributes.commands ?? []).some((c) => c.id === command))
    throw bad(`command "${command}" is not one of ${plugin.name}'s commands`);
  const tooltip = optStr(o.tooltip, "tooltip", 200);
  return {
    id: id(o.id),
    text,
    ...(tooltip ? { tooltip } : {}),
    ...(command ? { command } : {}),
  };
}

export interface Surfaces {
  setStatus(plugin: PluginInfo, item: unknown): void;
  clearStatus(plugin: PluginInfo, id: unknown): void;
  /** The plugin stopped: everything it showed goes. */
  drop(pluginId: string): void;
}

export function createSurfaces(sink: LiveSink): Surfaces {
  const plugins = new Map<string, PluginInfo>();
  const status = new Map<string, Map<string, StatusItemSpec>>();

  const mapOf = <T>(all: Map<string, Map<string, T>>, p: PluginInfo) => {
    plugins.set(p.id, p);
    let m = all.get(p.id);
    if (!m) {
      m = new Map();
      all.set(p.id, m);
    }
    return m;
  };

  return {
    setStatus(p, raw) {
      const item = statusItem(raw, p);
      const m = mapOf(status, p);
      if (!m.has(item.id) && m.size >= STATUS_MAX)
        throw new PluginError("TooMany", `a plugin has at most ${STATUS_MAX} status bar items`);
      m.set(item.id, item);
      sink.status(p, [...m.values()]);
    },
    clearStatus(p, raw) {
      const m = mapOf(status, p);
      if (m.delete(id(raw))) sink.status(p, [...m.values()]);
    },
    drop(pluginId) {
      const p = plugins.get(pluginId);
      if (!p) return;
      if (status.get(pluginId)?.size) sink.status(p, []);
      status.delete(pluginId);
      plugins.delete(pluginId);
    },
  };
}
