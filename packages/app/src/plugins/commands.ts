import type { PluginInfo } from "@nota/client";
import type { Command, CommandContext, Registry } from "../registry.ts";
import { pluginIcon } from "./icons.ts";
import type { PluginState } from "./trust.ts";

// The ⌘K commands plugins declare in their manifests (AC3, AC7). They
// are listed from the manifest alone, so a plugin that is off still
// explains itself and nothing runs to list them. Ids are namespaced
// `plugin:<plugin>/<command>`: the registry replaces by id, and a plugin
// must never replace a built-in such as `settings.open`.

export const pluginCommandId = (plugin: string, command: string) => `plugin:${plugin}/${command}`;

export interface PluginCommandDeps {
  /** The plugin's state on this device, read when the command runs. */
  state(p: PluginInfo): PluginState;
  /** Runs an enabled plugin's command. */
  run(p: PluginInfo, command: string, ctx: CommandContext): void | Promise<void>;
  /** Opens the enable dialog; `then` runs once the plugin is enabled. */
  enable(p: PluginInfo, then: () => void): void;
}

/** The commands of every plugin that has code and loaded. */
export function pluginCommands(plugins: PluginInfo[], d: PluginCommandDeps): Command[] {
  const out: Command[] = [];
  for (const p of plugins) {
    if (p.error || !p.main || !p.hash) continue;
    const on = d.state(p) === "on";
    for (const c of p.contributes.commands ?? []) {
      out.push({
        id: pluginCommandId(p.id, c.id),
        title: on ? c.title : `${c.title} · Enable ${p.name}…`,
        group: c.group ?? "Plugins",
        keywords: [...(c.keywords ?? []), p.name],
        icon: pluginIcon(c.icon),
        source: p.name,
        run: (ctx) =>
          d.state(p) === "on" ? d.run(p, c.id, ctx) : d.enable(p, () => void d.run(p, c.id, ctx)),
      });
    }
  }
  return out;
}

/** Registers commands; returns the disposer. */
export function registerCommands(r: Registry, commands: Command[]): () => void {
  const off = commands.map((c) => r.register("command", c));
  return () => {
    for (const f of off) f();
  };
}
