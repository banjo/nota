import type { PluginInfo } from "@nota/client";
import { describe, expect, test, vi } from "vite-plus/test";
import { PluginHost } from "../src/plugins/host.ts";
import { startupPlugins, whenIdle } from "../src/plugins/startup.ts";
import type { PluginState } from "../src/plugins/trust.ts";
import { fakeSandboxes } from "./pluginSandbox.ts";

// Manifest `activation: "startup"`: an enabled plugin boots once the app
// is idle; everything else stays lazy, and nothing that is off boots.

const H = "a".repeat(64);
const plugin = (id: string, over: Partial<PluginInfo> = {}): PluginInfo => ({
  id,
  name: id,
  apiVersion: 1,
  main: "main.js",
  contributes: { themes: [] },
  hash: H,
  dir: `.nota/plugins/${id}`,
  ...over,
});

describe("activation startup", () => {
  test("only enabled startup plugins that aren't running or failed", () => {
    const plugins = [
      plugin("eager", { activation: "startup" }),
      plugin("lazy"),
      plugin("off", { activation: "startup" }),
      plugin("changed", { activation: "startup" }),
      plugin("running", { activation: "startup" }),
      plugin("failed", { activation: "startup" }),
      plugin("broken", { activation: "startup", error: "bad" }),
    ];
    const states: Record<string, PluginState> = { off: "off", changed: "changed" };
    expect(
      startupPlugins(plugins, {
        state: (p) => states[p.id] ?? "on",
        running: (id) => id === "running",
        failed: (id) => id === "failed",
      }).map((p) => p.id),
    ).toEqual(["eager"]);
    // With nothing enabled, nothing at all.
    expect(
      startupPlugins(plugins, { state: () => "off", running: () => false, failed: () => false }),
    ).toEqual([]);
  });

  test("activate boots a plugin without running a command", async () => {
    const sandboxes = fakeSandboxes();
    const handle = vi.fn(async () => null);
    const host = new PluginHost({
      client: {
        pluginCode: async () => ({ hash: H, code: `nota.ui.toast("booted");` }),
      },
      trusted: () => H,
      handle,
      onError: () => {},
      sandbox: sandboxes.factory,
    });
    await host.activate(plugin("eager", { activation: "startup" }));
    expect(host.isRunning("eager")).toBe(true);
    expect(sandboxes.made).toBe(1);
    await vi.waitFor(() =>
      expect(handle).toHaveBeenCalledWith(
        expect.objectContaining({ id: "eager" }),
        "ui.toast",
        ["booted"],
        { active: false, notePath: undefined },
      ),
    );
    await host.activate(plugin("eager", { activation: "startup" }));
    expect(sandboxes.made).toBe(1);
  });

  test("whenIdle runs later and can be cancelled", () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    whenIdle(fn);
    const cancel = whenIdle(fn);
    cancel();
    vi.advanceTimersByTime(4000);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
