import type { PluginInfo } from "@nota/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { createMemoryClient } from "../../../scripts/perf/app/memory-client.ts";
import { registerBuiltins } from "../src/builtins/index.tsx";
import { createRegistry, type CommandContext } from "../src/registry.ts";
import { createPluginApi } from "../src/plugins/api.ts";
import { pluginCommandId, pluginCommands, registerCommands } from "../src/plugins/commands.ts";
import { EnableBody } from "../src/plugins/EnableDialog.tsx";
import { PluginHost } from "../src/plugins/host.ts";
import { PLUGIN_ICONS } from "../src/plugins/icons.ts";
import { stepRows } from "../src/plugins/PluginStep.tsx";
import {
  answer,
  ask,
  pluginEnterHint,
  promptValue,
  usePluginPrompt,
} from "../src/plugins/prompt.ts";
import type { PluginState } from "../src/plugins/trust.ts";
import { rankCommands } from "../src/lib/commands.ts";
import { useUI } from "../src/state.ts";
import { readFileSync } from "node:fs";
import { fakeSandboxes } from "./pluginSandbox.ts";

const H = "a".repeat(64);

function plugin(over: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id: "picker",
    name: "Picker",
    author: "Ada",
    version: "1.0.0",
    apiVersion: 1,
    main: "main.js",
    permissions: ["notes:read", "notes:write"],
    contributes: {
      themes: [],
      commands: [{ id: "choose", title: "Choose a colour", keywords: ["paint"], icon: "sparkles" }],
    },
    hash: H,
    dir: ".nota/plugins/picker",
    ...over,
  };
}

const ctx = { notePath: "A.md" } as CommandContext;

beforeEach(() => {
  answer(null);
  useUI.setState({ palette: { open: false, mode: "all" } });
});

describe("plugin commands in ⌘K", () => {
  test("an enabled plugin's commands show under their title, labelled with the plugin", () => {
    const [c] = pluginCommands([plugin()], { state: () => "on", run: vi.fn(), enable: vi.fn() });
    expect(c).toMatchObject({
      id: "plugin:picker/choose",
      title: "Choose a colour",
      group: "Plugins",
      source: "Picker",
      icon: PLUGIN_ICONS.sparkles,
    });
    expect(rankCommands([c!], "choose col")).toHaveLength(1);
    expect(rankCommands([c!], "paint")).toHaveLength(1);
  });

  test("a plugin that is off says so, and running the command opens the enable dialog, never the code", () => {
    const run = vi.fn();
    const enable = vi.fn();
    for (const st of ["off", "changed"] as PluginState[]) {
      const [c] = pluginCommands([plugin()], { state: () => st, run, enable });
      expect(c!.title).toBe("Choose a colour · Enable Picker…");
      void c!.run(ctx);
    }
    expect(run).not.toHaveBeenCalled();
    expect(enable).toHaveBeenCalledTimes(2);
    // Once enabled, the dialog's continuation runs the command.
    enable.mock.calls[0]![1]();
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ id: "picker" }), "choose", ctx);
  });

  test("broken plugins and theme-only plugins add no commands", () => {
    const cmds = pluginCommands(
      [plugin({ error: "bad manifest" }), plugin({ id: "t", main: undefined, hash: undefined })],
      { state: () => "on", run: vi.fn(), enable: vi.fn() },
    );
    expect(cmds).toEqual([]);
  });

  test("ids are namespaced, so a plugin can't replace a built-in", () => {
    const r = createRegistry();
    registerBuiltins(r);
    const builtin = r.command("settings.open");
    expect(builtin).toBeDefined();
    const sneaky = plugin({
      id: "settings",
      contributes: { themes: [], commands: [{ id: "open", title: "Open settings" }] },
    });
    const off = registerCommands(
      r,
      pluginCommands([sneaky], { state: () => "on", run: vi.fn(), enable: vi.fn() }),
    );
    expect(r.command("settings.open")).toBe(builtin);
    expect(r.command(pluginCommandId("settings", "open"))?.title).toBe("Open settings");
    off();
    expect(r.command("plugin:settings/open")).toBeUndefined();
  });

  test("the icons are the ones internal/plugins/icons.json allows", () => {
    const names = JSON.parse(
      readFileSync(new URL("../../../internal/plugins/icons.json", import.meta.url), "utf8"),
    ) as string[];
    expect(Object.keys(PLUGIN_ICONS).sort()).toEqual([...names].sort());
  });
});

describe("pick and input steps", () => {
  test("a command runs, opens a pick in ⌘K, and gets the chosen value", async () => {
    const client = createMemoryClient([{ path: "A.md", body: "# A\n" }]);
    const sandboxes = fakeSandboxes();
    const p = plugin();
    const host = new PluginHost({
      client: {
        pluginCode: async () => ({
          hash: H,
          code: `nota.command("choose", async ({ notePath }) => {
            const c = await nota.ui.pick({ placeholder: "Colour", items: [
              { value: "r", label: "Red" }, { value: "g", label: "Green", detail: "calm" } ] });
            if (c === null) return "cancelled";
            await nota.notes.setProperties(notePath, { set: { colour: c } });
            return c;
          });`,
        }),
      },
      trusted: () => H,
      handle: createPluginApi({
        client,
        open: vi.fn(),
        toast: vi.fn(),
        prompt: (pr, pl) => ask(pr, pl.name),
      }),
      onError: (_p, m) => {
        throw new Error(m);
      },
      sandbox: sandboxes.factory,
    });
    const done = host.run(p, "choose", { notePath: "A.md" });
    await vi.waitFor(() => expect(usePluginPrompt.getState().prompt).not.toBeNull());
    const ui = useUI.getState().palette;
    expect(ui).toMatchObject({ open: true, mode: "plugin" });
    expect(usePluginPrompt.getState().prompt).toMatchObject({
      kind: "pick",
      placeholder: "Colour",
      from: "Picker",
    });
    const step = usePluginPrompt.getState().prompt!;
    expect(stepRows(step, "gre")).toEqual([{ value: "g", label: "Green", detail: "calm" }]);
    expect(stepRows(step, "").map((r) => r.label)).toEqual(["Red", "Green"]);
    answer("g");
    await expect(done).resolves.toBe("g");
    expect(useUI.getState().palette.open).toBe(false);
    expect((await client.get("A.md")).properties).toMatchObject({ colour: "g" });

    // Esc (the palette closes) resolves the step with null.
    const again = host.run(p, "choose", { notePath: "A.md" });
    await vi.waitFor(() => expect(usePluginPrompt.getState().prompt).not.toBeNull());
    useUI.getState().closePalette();
    await expect(again).resolves.toBe("cancelled");
  });

  test("an input step starts from its value; a new step rejects the open one", async () => {
    const first = ask({ kind: "input", placeholder: "Name", value: "Draft" }, "P");
    const step = usePluginPrompt.getState().prompt!;
    expect(promptValue()).toBe("Draft");
    expect(stepRows(step, "Draft ")).toEqual([{ value: "Draft ", label: "Use “Draft”" }]);
    const second = ask({ kind: "pick", items: [{ value: "x", label: "X" }] }, "P");
    await expect(first).rejects.toMatchObject({ code: "Cancelled" });
    expect(useUI.getState().palette).toMatchObject({ open: true, mode: "plugin" });
    answer("x");
    await expect(second).resolves.toBe("x");
  });
});

describe("enable dialog", () => {
  test("names the permissions in plain words, the author, version and a short hash", () => {
    const html = renderToStaticMarkup(<EnableBody plugin={plugin()} />);
    expect(html).toContain("Read your notes");
    expect(html).toContain("Change your notes");
    expect(html).toContain("by Ada, version 1.0.0");
    expect(html).toContain(H.slice(0, 12));
    expect(html).not.toContain(H.slice(0, 13));
    expect(renderToStaticMarkup(<EnableBody plugin={plugin()} changed />)).toContain(
      "changed while you were looking",
    );
    expect(renderToStaticMarkup(<EnableBody plugin={plugin({ permissions: [] })} />)).toContain(
      "without reading your notes",
    );
  });
});

describe("⌘K footer in a plugin step", () => {
  test("a pick says select, an input says done", () => {
    void ask({ kind: "pick", items: [{ value: "a", label: "A" }] }, "P").catch(() => {});
    expect(pluginEnterHint()).toBe("↵ select");
    void ask({ kind: "input" }, "P").catch(() => {});
    expect(pluginEnterHint()).toBe("↵ done");
    answer(null);
  });
});
