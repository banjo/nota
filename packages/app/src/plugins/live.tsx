import type { PluginInfo } from "@nota/client";
import type { Registry } from "../registry.ts";
import { pluginCommandId } from "./commands.ts";
import type { LiveSink } from "./surfaces.ts";

// The main window's side of what running plugins show (surfaces.ts
// checks and keeps it), put into the contribution registry under the
// plugin's namespace: ids are `plugin:<plugin>/<id>`, so a plugin never
// replaces a built-in.

/** After the built-ins, in the order the plugin set them. */
const STATUS_ORDER = 1000;

export function createLiveSink(registry: Registry): LiveSink & { clear(): void } {
  const offs = new Map<string, (() => void)[]>();
  const replace = (key: string, next: (() => void)[]) => {
    for (const off of offs.get(key) ?? []) off();
    if (next.length) offs.set(key, next);
    else offs.delete(key);
  };
  return {
    status(p: PluginInfo, items) {
      replace(
        `status:${p.id}`,
        items.map((it, i) =>
          registry.register("statusItem", {
            id: `plugin:${p.id}/${it.id}`,
            order: STATUS_ORDER + i,
            text: it.text,
            tooltip: it.tooltip ? `${it.tooltip} · ${p.name}` : p.name,
            command: it.command ? pluginCommandId(p.id, it.command) : undefined,
            source: p.name,
          }),
        ),
      );
    },
    decorations(p, map) {
      replace(
        `tree:${p.id}`,
        map
          ? [
              registry.register("treeDecorator", {
                id: `plugin:${p.id}`,
                decorate: (item) => {
                  const d = Object.hasOwn(map, item.path) ? map[item.path] : undefined;
                  if (!d) return null;
                  return {
                    ...(d.badge !== undefined ? { badge: d.badge } : {}),
                    // A token, checked in surfaces.ts: the theme's colour.
                    ...(d.dot ? { dot: `var(--${d.dot})` } : {}),
                    label: d.label ?? p.name,
                  };
                },
              }),
            ]
          : [],
      );
    },
    clear() {
      for (const key of offs.keys()) replace(key, []);
    },
  };
}
