import type { PluginCode, PluginCommand, PluginInfo, PluginPermission } from "./types.ts";

// The plugin list and code as the desktop bindings and the API send
// them, mapped field by field: nothing the backend adds leaks through,
// and a field it renames shows up as missing in the tests.

type Raw = Record<string, unknown>;

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const strs = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined;

function command(c: Raw): PluginCommand {
  const out: PluginCommand = { id: str(c.id) ?? "", title: str(c.title) ?? "" };
  if (str(c.group)) out.group = str(c.group);
  if (strs(c.keywords)?.length) out.keywords = strs(c.keywords);
  if (str(c.icon)) out.icon = str(c.icon);
  return out;
}

/** One plugin of the list, as the app types it. */
export function toPluginInfo(raw: unknown): PluginInfo {
  const p = (raw ?? {}) as Raw;
  const contributes = (p.contributes ?? {}) as Raw;
  const out: PluginInfo = {
    id: str(p.id) ?? "",
    name: str(p.name) ?? str(p.id) ?? "",
    contributes: {
      themes: Array.isArray(contributes.themes)
        ? (contributes.themes as PluginInfo["contributes"]["themes"])
        : [],
    },
    dir: str(p.dir) ?? "",
  };
  if (str(p.version)) out.version = str(p.version);
  if (str(p.description)) out.description = str(p.description);
  if (str(p.author)) out.author = str(p.author);
  const apiVersion = p.apiVersion ?? p.api_version;
  if (typeof apiVersion === "number") out.apiVersion = apiVersion;
  if (str(p.main)) out.main = str(p.main);
  const perms = strs(p.permissions);
  if (perms?.length) out.permissions = perms as PluginPermission[];
  if (p.activation === "startup") out.activation = "startup";
  if (Array.isArray(contributes.commands))
    out.contributes.commands = (contributes.commands as Raw[]).map(command);
  if (str(p.hash)) out.hash = str(p.hash);
  if (str(p.error)) out.error = str(p.error);
  return out;
}

export function toPluginCode(raw: unknown): PluginCode {
  const c = (raw ?? {}) as Raw;
  return { hash: str(c.hash) ?? "", code: str(c.code) ?? "" };
}
