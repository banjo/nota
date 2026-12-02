import type { PluginInfo } from "@nota/client";
import { bad, checkPath, obj, optStr, str } from "./args.ts";
import { PluginError } from "./rpc.ts";

// What a running plugin shows in the app (docs/plugins.md): status bar
// items, tree decorations and panels. The API's calls are checked here and kept per plugin; `sink` (live.tsx, in the main bundle) puts them
// into the contribution registry. When a plugin stops, all of it goes.
// Loaded with the engine; it imports nothing but types from the app.

export const STATUS_MAX = 3;
export const STATUS_TEXT_MAX = 40;
export const DECORATION_MAX = 10_000;
export const PANEL_MAX = 3;
export const BLOCK_MAX = 50;
export const LIST_MAX = 200;
export const MARKDOWN_MAX = 20_000;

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

export interface ListItem {
  text: string;
  /** A note: the item opens it. */
  path?: string;
  badge?: string;
}

export type PanelBlock =
  | { type: "markdown"; text: string }
  | { type: "list"; items: ListItem[] }
  | { type: "empty"; text: string };

export interface PanelSpec {
  id: string;
  title: string;
  blocks: PanelBlock[];
  /** Only on notes whose frontmatter matches, as a view's `where`. */
  where?: Record<string, string>;
}

/** Where the contributions go: the registry, through live.tsx. */
export interface LiveSink {
  status(plugin: PluginInfo, items: StatusItemSpec[]): void;
  decorations(plugin: PluginInfo, map: Record<string, DecorationSpec> | null): void;
  panels(plugin: PluginInfo, panels: PanelSpec[]): void;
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

function block(v: unknown, i: number): PanelBlock {
  const o = obj(v, `blocks[${i}]`);
  switch (o.type) {
    case "markdown":
      return { type: "markdown", text: str(o.text, `blocks[${i}].text`, MARKDOWN_MAX) };
    case "empty":
      return { type: "empty", text: str(o.text ?? "Nothing here", `blocks[${i}].text`, 200) };
    case "list": {
      if (!Array.isArray(o.items)) throw bad(`blocks[${i}].items must be a list`);
      if (o.items.length > LIST_MAX) throw bad(`a list has at most ${LIST_MAX} items`);
      return {
        type: "list",
        items: o.items.map((x, j) => {
          const it = obj(x, `blocks[${i}].items[${j}]`);
          const path = it.path === undefined || it.path === null ? undefined : checkPath(it.path);
          const b = it.badge;
          if (b !== undefined && b !== null && typeof b !== "string" && typeof b !== "number")
            throw bad("a badge is text or a number");
          const badge = b === undefined || b === null ? undefined : String(b);
          if (badge !== undefined && badge.length > 12)
            throw bad("a badge has at most 12 characters");
          return {
            text: str(it.text, `blocks[${i}].items[${j}].text`, 200),
            ...(path ? { path } : {}),
            ...(badge !== undefined ? { badge } : {}),
          };
        }),
      };
    }
    default:
      throw bad(`blocks[${i}].type must be markdown, list or empty`);
  }
}

function where(v: unknown): Record<string, string> | undefined {
  if (v === undefined || v === null) return undefined;
  const o = obj(v, "where");
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(o)) {
    if (!/^[\w-]{1,60}$/.test(k)) throw bad(`where: "${k}" is not a property name`);
    if (typeof x !== "string" && typeof x !== "number" && typeof x !== "boolean")
      throw bad(`where.${k}: value must be a string, number or boolean`);
    out[k] = String(x);
  }
  return out;
}

function panel(v: unknown): PanelSpec {
  const o = obj(v, "panel");
  if (!Array.isArray(o.blocks)) throw bad("blocks must be a list");
  if (o.blocks.length > BLOCK_MAX) throw bad(`a panel has at most ${BLOCK_MAX} blocks`);
  const w = where(o.where);
  return {
    id: id(o.id),
    title: str(o.title, "title", 60),
    blocks: o.blocks.map(block),
    ...(w ? { where: w } : {}),
  };
}

export interface Surfaces {
  setStatus(plugin: PluginInfo, item: unknown): void;
  clearStatus(plugin: PluginInfo, id: unknown): void;
  /** Replaces the plugin's decorations: {[path]: {badge?, dot?, label?}}. */
  decorate(plugin: PluginInfo, map: unknown): void;
  /** Adds or replaces one of the plugin's panels (by id). */
  setPanel(plugin: PluginInfo, panel: unknown): void;
  clearPanel(plugin: PluginInfo, id: unknown): void;
  /** The plugin stopped: everything it showed goes. */
  drop(pluginId: string): void;
}

export function createSurfaces(sink: LiveSink): Surfaces {
  const plugins = new Map<string, PluginInfo>();
  const status = new Map<string, Map<string, StatusItemSpec>>();
  const decorated = new Set<string>();
  const panels = new Map<string, Map<string, PanelSpec>>();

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
    setPanel(p, raw) {
      const spec = panel(raw);
      const m = mapOf(panels, p);
      if (!m.has(spec.id) && m.size >= PANEL_MAX)
        throw new PluginError("TooMany", `a plugin has at most ${PANEL_MAX} panels`);
      m.set(spec.id, spec);
      sink.panels(p, [...m.values()]);
    },
    clearPanel(p, raw) {
      const m = mapOf(panels, p);
      if (m.delete(id(raw))) sink.panels(p, [...m.values()]);
    },
    drop(pluginId) {
      const p = plugins.get(pluginId);
      if (!p) return;
      if (status.get(pluginId)?.size) sink.status(p, []);
      if (decorated.delete(pluginId)) sink.decorations(p, null);
      if (panels.get(pluginId)?.size) sink.panels(p, []);
      panels.delete(pluginId);
      status.delete(pluginId);
      plugins.delete(pluginId);
    },
  };
}
