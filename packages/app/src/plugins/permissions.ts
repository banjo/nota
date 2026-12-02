import type { PluginPermission } from "@nota/client";

/** A permission in plain words, for the enable dialog and Settings. */
export const PERMISSION_TEXT: Readonly<Record<PluginPermission, string>> = {
  "notes:read": "Read your notes",
  "notes:write": "Change your notes (create, edit and move; never delete)",
  network: "Connect to the internet",
};

export const permissionText = (p: string) =>
  Object.hasOwn(PERMISSION_TEXT, p) ? PERMISSION_TEXT[p as PluginPermission] : p;

/** The first 12 hex digits of a plugin's hash, as the dialog shows it. */
export const shortHash = (hash?: string) => (hash ?? "").slice(0, 12);
