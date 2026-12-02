import type { PluginInfo } from "@nota/client";
import { bad, checkPath, obj, optStr, str } from "./args.ts";
import { PluginError } from "./rpc.ts";

// What a running plugin shows in the app (docs/plugins.md): status bar
// items and tree decorations. The API's calls are checked here and kept per plugin; `sink` (live.tsx, in the main bundle) puts them
// into the contribution registry. When a plugin stops, all of it goes.
// Loaded with the engine; it imports nothing but types from the app.

export const STATUS_MAX = 3;
export const STATUS_TEXT_MAX = 40;
export const DECORATION_MAX = 10_000;

/** Colours a dot may have: the app's tokens, never a free colour. */
export const DOT_TOKENS = [
  "ink",
  "success",
  "warning",
  "danger",
  "faint",
  "icon-red",
  "icon-orange",
  "icon-yellow",
  "icon-green",
  "icon-blue",
  "icon-purple",
  "icon-pink",
  "icon-gray",
] as const;

export interface StatusItemSpec {
  id: string;
  text: string;
  tooltip?: string;
  /** One of the plugin's own commands (its manifest id). */
  command?: string;
}

export interface DecorationSpec {
  badge?: string | number;
  /** A token of DOT_TOKENS. */
  dot?: string;
  label?: string;
}

/** Where the contributions go: the registry, through live.tsx. */
export interface LiveSink {
  status(plugin: PluginInfo, items: StatusItemSpec[]): void;
  decorations(plugin: PluginInfo, map: Record<string, DecorationSpec> | null): void;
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

function decoration(v: unknown, path: string): DecorationSpec | null {
  const o = obj(v, path);
  const out: DecorationSpec = {};
  if (o.badge !== undefined && o.badge !== null) {
    if (typeof o.badge === "number") {
      if (!Number.isFinite(o.badge)) throw bad(`${path}: badge must be a number or text`);
      out.badge = o.badge;
    } else out.badge = str(o.badge, `${path}: badge`, 12);
  }
  if (o.dot !== undefined && o.dot !== null) {
    const dot = str(o.dot, `${path}: dot`, 20);
    if (!(DOT_TOKENS as readonly string[]).includes(dot))
      throw bad(`${path}: dot "${dot}" is not a colour token (use ${DOT_TOKENS.join(", ")})`);
    out.dot = dot;
  }
  const label = optStr(o.label, `${path}: label`, 100);
  if (label) out.label = label;
  return out.badge === undefined && !out.dot ? null : out;
}

export interface Surfaces {
  setStatus(plugin: PluginInfo, item: unknown): void;
  clearStatus(plugin: PluginInfo, id: unknown): void;
  /** Replaces the plugin's decorations: {[path]: {badge?, dot?, label?}}. */
  decorate(plugin: PluginInfo, map: unknown): void;
  /** The plugin stopped: everything it showed goes. */
  drop(pluginId: string): void;
}

export function createSurfaces(sink: LiveSink): Surfaces {
  const plugins = new Map<string, PluginInfo>();
  const status = new Map<string, Map<string, StatusItemSpec>>();
  const decorated = new Set<string>();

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
    decorate(p, raw) {
      const o = obj(raw, "decorations");
      const entries = Object.entries(o);
      if (entries.length > DECORATION_MAX)
        throw new PluginError("TooMany", `at most ${DECORATION_MAX} decorations`);
      const out: Record<string, DecorationSpec> = {};
      for (const [path, v] of entries) {
        const d = decoration(v, checkPath(path));
        if (d) out[path] = d;
      }
      plugins.set(p.id, p);
      const any = Object.keys(out).length > 0;
      if (any) decorated.add(p.id);
      else if (!decorated.delete(p.id)) return;
      sink.decorations(p, any ? out : null);
    },
    drop(pluginId) {
      const p = plugins.get(pluginId);
      if (!p) return;
      if (status.get(pluginId)?.size) sink.status(p, []);
      if (decorated.delete(pluginId)) sink.decorations(p, null);
      status.delete(pluginId);
      plugins.delete(pluginId);
    },
  };
}
