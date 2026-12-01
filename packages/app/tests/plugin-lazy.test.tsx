import type { NotesClient, PluginInfo } from "@nota/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { ClientContext } from "../src/context.ts";
import { keys } from "../src/queries.ts";

// AC10: plugins cost nothing where they don't belong. The runtime
// (commands, enable dialog, the engine loader) mounts only in the main
// window and only when the vault has a plugin with code; no sandbox
// exists before a command runs (plugin-host.test.ts).

vi.mock("../src/plugins/runtime.tsx", () => ({ PluginRuntime: () => <i>plugin-runtime</i> }));

const { PluginRuntimeGate } = await import("../src/plugins/gate.tsx");

const theme: PluginInfo = {
  id: "sunset",
  name: "Sunset",
  contributes: { themes: [{ id: "sunset", name: "Sunset" }] },
  dir: ".nota/plugins/sunset",
};
const code: PluginInfo = {
  id: "daily",
  name: "Daily",
  apiVersion: 1,
  main: "main.js",
  permissions: [],
  contributes: { themes: [], commands: [{ id: "today", title: "Today" }] },
  hash: "a".repeat(64),
  dir: ".nota/plugins/daily",
};

function render(plugins: PluginInfo[]) {
  const qc = new QueryClient();
  qc.setQueryData(keys.plugins, plugins);
  const client = { kind: "web", plugins: async () => plugins } as unknown as NotesClient;
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ClientContext.Provider value={client}>
        <PluginRuntimeGate />
      </ClientContext.Provider>
    </QueryClientProvider>,
  );
}

describe("plugins load lazily", () => {
  test("no runtime without a plugin that has code", () => {
    expect(render([])).toBe("");
    expect(render([theme])).toBe("");
    expect(render([{ ...code, error: "bad" }])).toBe("");
  });

  test("the runtime mounts once a plugin with code is there", () => {
    expect(render([theme, code])).toContain("plugin-runtime");
  });

  test("Quick Capture and the engine stay apart from the runtime", () => {
    const src = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
    // The capture window is NotaProviders + CaptureApp, without Shell,
    // which is where the gate is mounted.
    expect(src("../src/components/Capture.tsx")).not.toMatch(/plugins\//);
    expect(src("../src/App.tsx")).not.toMatch(/plugins\//);
    expect(src("../src/components/Shell.tsx")).toContain("<PluginRuntimeGate />");
    // The engine is loaded with import(), never statically.
    expect(src("../src/plugins/runtime.tsx")).toContain('import("./engine.ts")');
    expect(src("../src/plugins/runtime.tsx")).not.toMatch(
      /^import (?!type )[^;]*from "\.\/(engine|host|api)\.ts"/m,
    );
  });
});
