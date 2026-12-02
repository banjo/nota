import { PluginError } from "./rpc.ts";

// Checks of a plugin's call arguments (api.ts, surfaces.ts): a wrong
// type or size rejects the call with InvalidArgument.

export const bad = (message: string) => new PluginError("InvalidArgument", message);

export function str(v: unknown, name: string, max = 10_000): string {
  if (typeof v !== "string") throw bad(`${name} must be a string`);
  if (v.length > max) throw bad(`${name} is longer than ${max} characters`);
  return v;
}

export function optStr(v: unknown, name: string, max?: number): string | undefined {
  return v === undefined || v === null ? undefined : str(v, name, max);
}

export function obj(v: unknown, name: string): Record<string, unknown> {
  if (v === undefined || v === null) return {};
  if (typeof v !== "object" || Array.isArray(v)) throw bad(`${name} must be an object`);
  return v as Record<string, unknown>;
}

export function strings(v: unknown, name: string): string[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string"))
    throw bad(`${name} must be a list of strings`);
  return v as string[];
}

/**
 * A vault path a plugin may touch: relative, no empty, `.` or `..`
 * segments, and no segment that starts with a dot, so `.nota/` (hooks,
 * plugins, the index) and other hidden files stay out of reach.
 */
export function checkPath(v: unknown, name = "path"): string {
  const p = str(v, name, 1024);
  if (!p) throw bad(`${name} is empty`);
  if (p.startsWith("/") || p.includes("\\") || p.includes("\0"))
    throw bad(`${name} must be a path inside the vault`);
  for (const seg of p.split("/")) {
    if (!seg) throw bad(`${name} has an empty segment`);
    if (seg.startsWith(".")) throw bad(`${name} may not name a hidden file or folder`);
  }
  return p;
}
