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
    clear() {
      for (const key of offs.keys()) replace(key, []);
    },
  };
}
