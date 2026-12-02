import type {
  Note,
  NoteInfo,
  NotesClient,
  PluginInfo,
  PluginPermission,
  PropertyPatch,
} from "@nota/client";
import { EVENT_NAMES, type EventName } from "./events.ts";
import type { CallInfo } from "./host.ts";
import type { Surfaces } from "./surfaces.ts";
import type { OpenNote } from "./openNote.ts";
import { bad, checkPath, obj, optStr, str, strings } from "./args.ts";
import { PluginError } from "./rpc.ts";

export { checkPath };

// Notes API v1 (docs/plugin-api.md): the method table a plugin's calls are
// answered from. Every method names the permission it needs, checked
// here on the host against the manifest, and checks its arguments.
// Writes go through NotesClient, so they land in history and sync; a
// write to the note open in the editor goes through the editor.
//
// It imports nothing but types from the rest of the app: it is loaded
// lazily with the host (engine.ts), and a module shared with the main
// bundle would be split out of it into a chunk of its own.

export interface PickItem {
  value: string;
  label: string;
  detail?: string;
}

export type Prompt =
  | { kind: "pick"; items: PickItem[]; placeholder?: string }
  | { kind: "input"; placeholder?: string; value?: string };

export interface ApiContext {
  client: NotesClient;
  /** A write landed: update the caches (queries.ts noteWritten + the tree). */
  written?: (note: Note) => void;
  /** Notes moved: the tree changed. */
  changed?: () => void;
  /** Opens a note. */
  open: (path: string) => void;
  /** A note moved: follow it if it is on screen. */
  moved?: (from: string, to: string) => void;
  toast: (text: string, plugin: PluginInfo) => void;
  /** Turns ⌘K into a pick or input step; the answer, or null on Esc. */
  prompt: (p: Prompt, plugin: PluginInfo) => Promise<string | null>;
  /** The editor's handle for a path, when that note is open. */
  openNote?: (path: string) => OpenNote | null;
  /** The note open in the editor, whichever it is. */
  activeNote?: () => OpenNote | null;
  /** Events a plugin listens for (events.ts). */
  events?: { subscribe(pluginId: string, name: EventName): void };
  /** What plugins show in the app: status bar, tree, panels (surfaces.ts). */
  surfaces?: Surfaces;
}

type Method = {
  permission?: PluginPermission;
  run(c: ApiContext, args: unknown[], plugin: PluginInfo, call: CallInfo): Promise<unknown>;
};

export const PICK_MAX = 1000;
/** A plugin's data.json, as the Go core caps it. */
export const STORAGE_MAX = 256 << 10;
const TEXT_MAX = 200;

/** A note's path: a vault path ending in .md. */
function notePath(v: unknown, name = "path"): string {
  const p = checkPath(v, name);
  if (!p.toLowerCase().endsWith(".md")) throw bad(`${name} must be a note (.md)`);
  return p;
}

/** A folder: "/" or "" is the vault root, else a vault path. */
function folder(v: unknown, name = "folder"): string {
  if (v === "/" || v === "") return v;
  return checkPath(v, name);
}

const visible = (n: { path: string }) => !n.path.split("/").some((s) => s.startsWith("."));

/** A note in a list, as plain JSON in the API's shape. */
function info(n: NoteInfo) {
  return {
    path: n.path,
    folder: n.folder,
    title: n.title,
    tags: [...n.tags],
    properties: { ...n.properties },
    ...(n.created ? { created: n.created } : {}),
    ...(n.updated ? { updated: n.updated } : {}),
    modified: n.modified,
    ...(n.snippet ? { snippet: n.snippet } : {}),
  };
}

const note = (n: Note) => ({ ...info(n), body: n.body, content: n.content });

function listQuery(v: unknown) {
  const q = obj(v, "query");
  const limit = q.limit;
  if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1))
    throw bad("limit must be a positive whole number");
  return {
    ...(q.folder !== undefined ? { folder: q.folder === "/" ? "" : folder(q.folder) } : {}),
    ...(q.tag !== undefined ? { tag: str(q.tag, "tag", 200) } : {}),
    ...(q.where !== undefined ? { where: strings(q.where, "where") } : {}),
    ...(q.sort !== undefined ? { sort: str(q.sort, "sort", 100) } : {}),
    ...(limit !== undefined ? { limit: Math.min(limit as number, 1000) } : {}),
  };
}

function patch(v: unknown): PropertyPatch {
  const p = obj(v, "patch");
  const tags = p.tags === undefined ? undefined : obj(p.tags, "tags");
  return {
    ...(p.set !== undefined ? { set: obj(p.set, "set") } : {}),
    ...(p.unset !== undefined ? { unset: strings(p.unset, "unset") } : {}),
    ...(tags
      ? {
          tags: { add: strings(tags.add, "tags.add"), remove: strings(tags.remove, "tags.remove") },
        }
      : {}),
  };
}

const wrote = (c: ApiContext, n: Note) => c.written?.(n);

const editorOf = (c: ApiContext, path: string) => c.openNote?.(path) ?? null;

/** The open note's text API, or NoEditor. */
function editorText(c: ApiContext) {
  const n = c.activeNote?.() ?? null;
  const t = n?.text() ?? null;
  if (!n || !t)
    throw new PluginError(
      "NoEditor",
      n ? "the note is in Reading mode" : "no note is open in the editor",
    );
  return { path: n.path, ...t };
}

function surfaces(c: ApiContext): Surfaces {
  if (!c.surfaces) throw new PluginError("Failed", "this is not available here");
  return c.surfaces;
}

const conflict = (path: string) =>
  new PluginError("Conflict", `${path} changed while the plugin was writing it`);

const methods: Record<string, Method> = {
  "notes.list": {
    permission: "notes:read",
    run: async (c, [q]) => (await c.client.list(listQuery(q))).filter(visible).map(info),
  },
  "notes.search": {
    permission: "notes:read",
    run: async (c, [q, f]) =>
      (await c.client.search(str(q, "query", 1000), listQuery(f))).filter(visible).map(info),
  },
  "notes.get": {
    permission: "notes:read",
    run: async (c, [p]) => note(await c.client.get(notePath(p))),
  },
  "notes.tags": {
    permission: "notes:read",
    run: async (c) => (await c.client.tags()).map((t) => ({ tag: t.tag, count: t.count })),
  },
  "notes.create": {
    permission: "notes:write",
    run: async (c, [input]) => {
      const i = obj(input, "input");
      const n = await c.client.create({
        title: optStr(i.title, "title", 200),
        body: optStr(i.body, "body", 1 << 20),
        folder: i.folder === undefined ? undefined : i.folder === "" ? "/" : folder(i.folder),
        tags: strings(i.tags, "tags"),
        properties: i.properties === undefined ? undefined : obj(i.properties, "properties"),
      });
      wrote(c, n);
      return note(n);
    },
  },
  "notes.save": {
    permission: "notes:write",
    run: async (c, [p, b]) => {
      const path = notePath(p);
      const body = str(b, "body", 1 << 20);
      const editor = editorOf(c, path);
      if (editor) {
        try {
          await editor.write(body);
        } catch {
          throw conflict(path);
        }
        return note(await c.client.get(path));
      }
      const cur = await c.client.get(path);
      const r = await c.client.save(path, body, { version: cur.version, hash: cur.hash });
      if (r.conflict) throw conflict(path);
      wrote(c, r.note);
      return note(r.note);
    },
  },
  "notes.setProperties": {
    permission: "notes:write",
    run: async (c, [p, pt]) => {
      const path = notePath(p);
      const change = patch(pt);
      // Typing in progress lands first, so the patch builds on it.
      await editorOf(c, path)?.flush();
      const cur = await c.client.get(path);
      const r = await c.client.patch(path, change, { version: cur.version, hash: cur.hash });
      if (r.conflict) throw conflict(path);
      wrote(c, r.note);
      return note(r.note);
    },
  },
  "notes.move": {
    permission: "notes:write",
    run: async (c, [p, f]) => {
      const path = notePath(p);
      const to = folder(f);
      await editorOf(c, path)?.flush();
      const r = await c.client.move(path, to === "" ? "/" : to);
      c.moved?.(r.from, r.path);
      c.changed?.();
      return r.path;
    },
  },
  "editor.selection": {
    permission: "notes:read",
    run: async (c) => {
      const e = editorText(c);
      return { path: e.path, ...e.selection() };
    },
  },
  "editor.insert": {
    permission: "notes:write",
    run: async (c, [t]) => {
      const text = str(t, "text", 1 << 20);
      editorText(c).edit(text, false);
      return null;
    },
  },
  "editor.replaceSelection": {
    permission: "notes:write",
    run: async (c, [t]) => {
      const text = str(t, "text", 1 << 20);
      editorText(c).edit(text, true);
      return null;
    },
  },
  "events.subscribe": {
    permission: "notes:read",
    run: async (c, [n], plugin) => {
      const name = str(n, "event", 40) as EventName;
      if (!EVENT_NAMES.includes(name))
        throw bad(`there is no event ${name}; use ${EVENT_NAMES.join(", ")}`);
      if (!c.events) throw new PluginError("Failed", "events are not available here");
      c.events.subscribe(plugin.id, name);
      return null;
    },
  },
  "statusBar.set": {
    run: async (c, [item], plugin) => {
      surfaces(c).setStatus(plugin, item);
      return null;
    },
  },
  "statusBar.clear": {
    run: async (c, [id], plugin) => {
      surfaces(c).clearStatus(plugin, id);
      return null;
    },
  },
  "tree.decorate": {
    run: async (c, [map], plugin) => {
      surfaces(c).decorate(plugin, map);
      return null;
    },
  },
  "panels.set": {
    run: async (c, [panel], plugin) => {
      surfaces(c).setPanel(plugin, panel);
      return null;
    },
  },
  "panels.clear": {
    run: async (c, [id], plugin) => {
      surfaces(c).clearPanel(plugin, id);
      return null;
    },
  },
  "storage.get": {
    run: async (c, _a, plugin) => {
      if (!c.client.pluginData) throw new PluginError("Failed", "storage is not available here");
      return (await c.client.pluginData(plugin.id)) ?? null;
    },
  },
  "storage.set": {
    run: async (c, [value], plugin) => {
      if (!c.client.setPluginData) throw new PluginError("Failed", "storage is not available here");
      let json: string | undefined;
      try {
        json = JSON.stringify(value ?? null);
      } catch {
        throw bad("the value must be JSON");
      }
      if (json === undefined) throw bad("the value must be JSON");
      if (new TextEncoder().encode(json).length > STORAGE_MAX)
        throw new PluginError("TooLarge", `storage holds at most ${STORAGE_MAX >> 10} KB`);
      await c.client.setPluginData(plugin.id, JSON.parse(json));
      return null;
    },
  },
  "ui.toast": {
    run: async (c, [t], plugin) => {
      c.toast(str(t, "text", TEXT_MAX), plugin);
      return null;
    },
  },
  "ui.open": {
    run: async (c, [p]) => {
      c.open(notePath(p));
      return null;
    },
  },
  "ui.pick": {
    run: async (c, [o], plugin, call) => {
      if (!call.active) throw new PluginError("NoCommand", "pick works only while a command runs");
      const opts = obj(o, "options");
      if (!Array.isArray(opts.items)) throw bad("items must be a list");
      if (opts.items.length > PICK_MAX) throw bad(`a pick has at most ${PICK_MAX} items`);
      const items = opts.items.map((x, i) => {
        const it = obj(x, `items[${i}]`);
        return {
          value: str(it.value, `items[${i}].value`, 1000),
          label: str(it.label, `items[${i}].label`, TEXT_MAX),
          ...(it.detail !== undefined
            ? { detail: str(it.detail, `items[${i}].detail`, TEXT_MAX) }
            : {}),
        };
      });
      return c.prompt(
        { kind: "pick", items, placeholder: optStr(opts.placeholder, "placeholder", TEXT_MAX) },
        plugin,
      );
    },
  },
  "ui.input": {
    run: async (c, [o], plugin, call) => {
      if (!call.active) throw new PluginError("NoCommand", "input works only while a command runs");
      const opts = obj(o, "options");
      return c.prompt(
        {
          kind: "input",
          placeholder: optStr(opts.placeholder, "placeholder", TEXT_MAX),
          value: optStr(opts.value, "value", 1000),
        },
        plugin,
      );
    },
  },
};

/** The API's methods and the permission each needs, for docs and tests. */
export const API_METHODS: Readonly<Record<string, PluginPermission | null>> = Object.fromEntries(
  Object.entries(methods).map(([m, d]) => [m, d.permission ?? null]),
);

/** A backend error as the plugin sees it. */
function pluginError(err: unknown): PluginError {
  if (err instanceof PluginError) return err;
  const e = err as { name?: unknown; code?: unknown; status?: unknown; message?: unknown } | null;
  // A plain error with a code, such as a pick replaced by another (prompt.ts).
  if (typeof e?.code === "string" && e.name !== "NotaError")
    return new PluginError(e.code, String(e.message));
  // NotesClient's NotaError, by its shape (no import: see the top).
  if (e?.name === "NotaError") {
    const err = e as { code: string; status: number; message: string };
    const code =
      err.code === "not_found"
        ? "NotFound"
        : err.code === "exists" || err.code === "conflict"
          ? "Conflict"
          : err.status === 400 || err.status === 422
            ? "InvalidArgument"
            : "Failed";
    return new PluginError(code, err.message);
  }
  return new PluginError("Failed", String((err as Error)?.message ?? err));
}

/** The handler PluginHost answers a plugin's calls with. */
export function createPluginApi(c: ApiContext) {
  return async (plugin: PluginInfo, method: string, args: unknown[], call: CallInfo) => {
    const m = Object.hasOwn(methods, method) ? methods[method] : undefined;
    if (!m) throw new PluginError("UnknownMethod", `there is no ${method}`);
    if (m.permission && !(plugin.permissions ?? []).includes(m.permission))
      throw new PluginError(
        "PermissionDenied",
        `${method} needs the ${m.permission} permission, which ${plugin.name} does not ask for`,
      );
    try {
      return await m.run(c, args, plugin, call);
    } catch (err) {
      throw pluginError(err);
    }
  };
}
