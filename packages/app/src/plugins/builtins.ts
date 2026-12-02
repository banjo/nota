import { toast } from "@nota/ui/sonner";
import { Puzzle, RotateCw, ScrollText } from "lucide-react";
import { keys } from "../queries.ts";
import type { CommandContext, Registry } from "../registry.ts";
import { reloadPlugins } from "./control.ts";
import { pluginLog } from "./log.ts";
import { ask } from "./prompt.ts";
import { usePluginStatus } from "./status.ts";

/** Scrolls Settings to an element (default: its Plugins section) once it has rendered. */
function showPluginsSection(id = "plugins", tries = 40) {
  const el = typeof document === "undefined" ? null : document.getElementById(id);
  if (el) el.scrollIntoView({ block: id === "plugins" ? "start" : "center" });
  else if (tries > 0) setTimeout(() => showPluginsSection(id, tries - 1), 50);
}

/** ⌘K "Plugins: Show log…": pick a plugin with code, open Settings at its log. */
export async function showPluginLog(ctx: CommandContext) {
  const all = await ctx.queryClient.fetchQuery({
    queryKey: keys.plugins,
    queryFn: () => ctx.client.plugins(),
  });
  const withCode = all.filter((p) => p.main);
  if (!withCode.length) {
    toast("No plugins with code in this vault");
    return;
  }
  const id =
    withCode.length === 1
      ? withCode[0]!.id
      : await ask(
          {
            kind: "pick",
            placeholder: "Show the log of…",
            items: withCode.map((p) => {
              const n = pluginLog.errors(p.id);
              const lines = pluginLog.entries(p.id).length;
              return {
                value: p.id,
                label: p.name || p.id,
                detail: n
                  ? `${n} error${n === 1 ? "" : "s"}`
                  : `${lines} line${lines === 1 ? "" : "s"}`,
              };
            }),
          },
          "Plugins",
        );
  if (!id) return;
  usePluginStatus.getState().showLog(id);
  ctx.navigate({ kind: "settings" });
  showPluginsSection(`plugin-log-${id}`);
}

/** ⌘K "Plugins: Manage…", "Plugins: Reload" (AC9) and "Plugins: Show log…". */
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
      id: "plugins.log",
      title: "Plugins: Show log…",
      group: "View",
      keywords: ["extensions", "console", "errors", "debug"],
      icon: ScrollText,
      run: (ctx) => showPluginLog(ctx),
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
