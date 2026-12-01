import { toast } from "@nota/ui/sonner";
import { Puzzle, RotateCw } from "lucide-react";
import type { Registry } from "../registry.ts";
import { reloadPlugins } from "./control.ts";

/** Scrolls Settings to its Plugins section once it has rendered. */
function showPluginsSection(tries = 40) {
  const el = typeof document === "undefined" ? null : document.getElementById("plugins");
  if (el) el.scrollIntoView({ block: "start" });
  else if (tries > 0) setTimeout(() => showPluginsSection(tries - 1), 50);
}

/** ⌘K "Plugins: Manage…" and "Plugins: Reload" (AC9). */
export function registerPluginBuiltins(r: Registry): () => void {
  const off = [
    r.register("command", {
      id: "plugins.manage",
      title: "Plugins: Manage…",
      group: "Go to",
      keywords: ["extensions", "enable", "disable", "settings"],
      icon: Puzzle,
      run: (ctx) => {
        ctx.navigate({ kind: "settings" });
        showPluginsSection();
      },
    }),
    r.register("command", {
      id: "plugins.reload",
      title: "Plugins: Reload",
      group: "View",
      keywords: ["extensions", "restart", "refresh"],
      icon: RotateCw,
      run: async (ctx) => {
        await reloadPlugins(ctx.client, ctx.queryClient);
        toast("Plugins reloaded");
      },
    }),
  ];
  return () => {
    for (const f of off) f();
  };
}
