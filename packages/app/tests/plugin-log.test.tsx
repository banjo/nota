import type { PluginInfo } from "@nota/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vite-plus/test";
import { registerBuiltins } from "../src/builtins/index.tsx";
import { createRegistry } from "../src/registry.ts";
import { PluginHost, pluginStack } from "../src/plugins/host.ts";
import {
  createPluginLog,
  LOG_LINE_MAX,
  LOG_MAX,
  LOG_RATE,
  type LogEntry,
  logText,
} from "../src/plugins/log.ts";
import { PluginLogView } from "../src/plugins/PluginLog.tsx";
import { PluginRow } from "../src/plugins/PluginsSection.tsx";
import { PluginError } from "../src/plugins/rpc.ts";
import { fakeSandboxes } from "./pluginSandbox.ts";

const H = "a".repeat(64);

function plugin(over: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id: "hello",
    name: "Hello",
    version: "0.1.0",
    apiVersion: 1,
    main: "main.js",
    permissions: [],
    contributes: { themes: [], commands: [{ id: "go", title: "Go" }] },
    hash: H,
    dir: ".nota/plugins/hello",
    ...over,
  };
}

/** A clock and a timer queue the test moves by hand. */
function clock() {
  let t = 1_000_000;
  const timers: { at: number; fn: () => void }[] = [];
  return {
    now: () => t,
    setTimer: (fn: () => void, ms: number) => {
      timers.push({ at: t + ms, fn });
      return 0 as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: () => void timers.splice(0),
    advance(ms: number) {
      t += ms;
      for (const x of timers.splice(0)) {
        if (x.at <= t) x.fn();
        else timers.push(x);
      }
    },
  };
}

describe("the plugin log", () => {
  test("keeps the last 200 lines per plugin and counts their errors", () => {
    const c = clock();
    const log = createPluginLog(c);
    for (let i = 0; i < LOG_MAX + 30; i++) {
      log.add("a", i % 2 ? "error" : "info", `line ${i}`);
      c.advance(50); // under the rate limit
    }
    log.add("b", "warn", "other plugin");
    const a = log.entries("a");
    expect(a).toHaveLength(LOG_MAX);
    expect(a[0]!.text).toBe("line 30");
    expect(a.at(-1)!.text).toBe(`line ${LOG_MAX + 29}`);
    expect(log.errors("a")).toBe(LOG_MAX / 2);
    expect(log.entries("b")).toHaveLength(1);
    log.clear("a");
    expect(log.entries("a")).toHaveLength(0);
    expect(log.errors("a")).toBe(0);
    expect(log.entries("b")).toHaveLength(1);
  });

  test("caps a line at 2 KB and takes only known levels", () => {
    const log = createPluginLog(clock());
    log.add("a", "info", "x".repeat(10_000));
    log.add("a", "shout", { toString: () => "odd" });
    const [big, odd] = log.entries("a");
    expect(big!.text).toHaveLength(LOG_LINE_MAX);
    expect(big!.text.endsWith("…")).toBe(true);
    expect(odd).toMatchObject({ level: "info", text: "odd" });
  });

  test("rate limit: 50 lines a second, then one line saying how many were dropped", () => {
    const c = clock();
    const log = createPluginLog(c);
    const seen = vi.fn();
    log.subscribe(seen);
    let kept = 0;
    for (let i = 0; i < 130; i++) if (log.add("a", "info", `n${i}`)) kept++;
    expect(kept).toBe(LOG_RATE);
    expect(log.entries("a")).toHaveLength(LOG_RATE);
    // The second ends: the dropped line appears without another log call.
    c.advance(1000);
    expect(log.entries("a").at(-1)).toMatchObject({
      level: "warn",
      text: "80 messages dropped (more than 50 a second)",
    });
    expect(log.add("a", "info", "next second")).toBe(true);
    expect(log.entries("a").at(-1)!.text).toBe("next second");
    expect(seen).toHaveBeenCalledTimes(LOG_RATE + 2);
  });

  test("Copy's text has time, level and text per line", () => {
    const at = new Date(2026, 11, 2, 14, 3, 7).getTime();
    const entries: LogEntry[] = [
      { time: at, level: "info", text: "hello" },
      { time: at, level: "error", text: "boom\n  at main.js:1" },
    ];
    expect(logText(entries)).toBe("14:03:07 info  hello\n14:03:07 error boom\n  at main.js:1");
  });
});

describe("the host logs for a plugin", () => {
  function setup(code: string, timeout = 200) {
    const lines: string[] = [];
    const errors: string[] = [];
    const host = new PluginHost({
      client: { pluginCode: async () => ({ hash: H, code }) },
      trusted: () => H,
      handle: async (_p, m) => {
        if (m === "ui.toast") return null;
        throw new PluginError("PermissionDenied", `${m} needs notes:write`);
      },
      onError: (_p, message) => errors.push(message),
      onLog: (id, level, text) => lines.push(`${id} ${level} ${text}`),
      sandbox: fakeSandboxes().factory,
      timeout,
    });
    return { host, lines, errors };
  }

  test("nota.log and console.* from the Worker, with the start", async () => {
    const t = setup(`
      console.log("loaded", { n: 1 });
      nota.command("go", async () => { nota.log.info("ran"); console.warn("careful"); });
    `);
    await t.host.run(plugin(), "go", {});
    await vi.waitFor(() =>
      expect(t.lines).toEqual([
        `hello info Started (0.1.0, hash ${H.slice(0, 12)})`,
        'hello info loaded {"n":1}',
        "hello info ran",
        "hello warn careful",
      ]),
    );
  });

  test("a command that throws: its stack, then why the plugin stopped", async () => {
    const t = setup(`nota.command("go", () => { throw new Error("boom"); });`);
    await expect(t.host.run(plugin(), "go", {})).rejects.toMatchObject({ message: "boom" });
    await vi.waitFor(() => expect(t.lines.filter((l) => l.includes(" error ")).length).toBe(2));
    const errs = t.lines.filter((l) => l.startsWith("hello error"));
    expect(errs[0]).toMatch(/^hello error Command "go" failed: Error: boom\n\s+at /);
    expect(errs[1]).toBe("hello error Stopped: go: boom");
    expect(t.errors).toEqual(["go: boom"]);
  });

  test("a call the app refuses is logged as a warning", async () => {
    const t = setup(`nota.command("go", async () => {
      try { await nota.notes.save("A.md", "x"); } catch {}
    });`);
    await t.host.run(plugin(), "go", {});
    await vi.waitFor(() =>
      expect(t.lines).toContain(
        "hello warn notes.save: PermissionDenied: notes.save needs notes:write",
      ),
    );
  });

  test("a hung command: the timeout is the reason it stopped", async () => {
    const t = setup(`nota.command("go", () => new Promise(() => {}));`, 100);
    await expect(t.host.run(plugin(), "go", {})).rejects.toMatchObject({ code: "Stopped" });
    expect(t.lines.at(-1)).toBe("hello error Stopped: did not answer within 0 s");
  });

  test("Reload: the stop is logged as info", async () => {
    const t = setup(`nota.command("go", () => {});`);
    await t.host.run(plugin(), "go", {});
    t.host.stop("hello", "reloaded");
    expect(t.lines.at(-1)).toBe("hello info Stopped: reloaded");
  });
});

describe("stacks point at the plugin's file", () => {
  test("blob: script lines become main.js lines, in WebKit, Firefox and Chromium formats", () => {
    const at = (l: number, c: number) => `blob:null/df46d918-81b4-4372-bdf8-6f843f57d9b0:${l}:${c}`;
    expect(pluginStack(`Error: boom\n@${at(20, 39)}`, "main.js", 2)).toBe(
      "Error: boom\n@main.js:18:39",
    );
    expect(pluginStack(`    at run (${at(3, 10)})`, "src/main.js", 2)).toBe(
      "    at run (src/main.js:1:9)",
    );
    expect(pluginStack(`go@blob:https://nota.example:8443/x-y:7:1`, "main.js", 2)).toBe(
      "go@main.js:5:1",
    );
    // A line of the bootstrap stays as it is.
    expect(pluginStack(`@${at(1, 5)}`, "main.js", 2)).toBe(`@${at(1, 5)}`);
  });
});

describe("Settings › Plugins › Log", () => {
  const noop = { enable: vi.fn(), review: vi.fn(), disable: vi.fn(), reload: vi.fn() };
  const view = (entries: LogEntry[], open: boolean) =>
    renderToStaticMarkup(
      <PluginLogView
        entries={entries}
        open={open}
        onToggle={vi.fn()}
        onCopy={vi.fn()}
        onClear={vi.fn()}
      />,
    );

  test("closed: only the disclosure, with the line count", () => {
    const html = view([{ time: 0, level: "info", text: "secret" }], false);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Log");
    expect(html).toContain("(1)");
    expect(html).not.toContain("secret");
  });

  test("open and empty: says what shows here, no Copy or Clear", () => {
    const html = view([], true);
    expect(html).toContain("Nothing logged yet");
    expect(html).not.toContain("Copy");
    expect(html).not.toContain("Clear");
  });

  test("open: time, level and text per line, Copy and Clear", () => {
    const at = new Date(2026, 11, 2, 9, 5, 1).getTime();
    const html = view(
      [
        { time: at, level: "info", text: "hello <b>" },
        { time: at, level: "error", text: "boom" },
      ],
      true,
    );
    expect(html).toContain('role="log"');
    expect(html).toContain("09:05:01");
    expect(html).toContain("hello &lt;b&gt;");
    expect(html).toMatch(/text-danger[^>]*>error</);
    expect(html).toContain("Copy");
    expect(html).toContain("Clear");
  });

  test("the row shows the error count as a badge, and the log under it", () => {
    const html = renderToStaticMarkup(
      <PluginRow
        plugin={plugin()}
        state="on"
        errorCount={2}
        log={<div>LOG HERE</div>}
        actions={noop}
      />,
    );
    expect(html).toContain('aria-label="2 errors in the log"');
    expect(html).toContain("LOG HERE");
    const none = renderToStaticMarkup(<PluginRow plugin={plugin()} state="on" actions={noop} />);
    expect(none).not.toContain("in the log");
  });

  test("⌘K has Plugins: Show log…, without a shortcut", () => {
    const r = createRegistry();
    registerBuiltins(r);
    const cmd = r.command("plugins.log");
    expect(cmd?.title).toBe("Plugins: Show log…");
    expect(cmd?.shortcut).toBeUndefined();
  });
});
