import type { PluginInfo, PluginPermission } from "@nota/client";
import { describe, expect, test, vi } from "vite-plus/test";
import { createMemoryClient } from "../../../scripts/perf/app/memory-client.ts";
import { API_METHODS, type ApiContext, checkPath, createPluginApi } from "../src/plugins/api.ts";
import type { OpenNote } from "../src/plugins/openNote.ts";
import { createSurfaces } from "../src/plugins/surfaces.ts";
import { fakeEditor } from "./pluginEditor.ts";

function plugin(permissions: PluginPermission[]): PluginInfo {
  return {
    id: "p",
    name: "Test plugin",
    apiVersion: 1,
    main: "main.js",
    permissions,
    contributes: { themes: [], commands: [] },
    hash: "a".repeat(64),
    dir: ".nota/plugins/p",
  };
}

function setup(over: Partial<ApiContext> = {}) {
  const client = createMemoryClient([
    {
      path: "Projects/Plan.md",
      body: "# Plan\nFirst draft #work\n",
      properties: { status: "draft" },
    },
    { path: "Templates/Daily.md", body: "# Daily\n## Today\n" },
    { path: "Inbox/Idea.md", body: "# Idea\nsomething\n" },
  ]);
  const ctx: ApiContext = {
    client,
    open: vi.fn(),
    moved: vi.fn(),
    toast: vi.fn(),
    prompt: vi.fn(async () => "picked"),
    openNote: () => null,
    activeNote: () => fakeEditor(),
    events: { subscribe: vi.fn() },
    surfaces: createSurfaces({ status: vi.fn(), decorations: vi.fn(), panels: vi.fn() }),
    ...over,
  };
  return { client, ctx, api: createPluginApi(ctx) };
}

const RUNNING = { active: true };

// One call per method, with arguments that work.
const CALLS: Record<string, unknown[]> = {
  "notes.list": [{ folder: "Projects" }],
  "notes.search": ["draft"],
  "notes.get": ["Projects/Plan.md"],
  "notes.tags": [],
  "notes.create": [{ title: "New", folder: "Projects", body: "hello" }],
  "notes.save": ["Inbox/Idea.md", "# Idea\nchanged\n"],
  "notes.setProperties": ["Projects/Plan.md", { set: { status: "done" } }],
  "notes.move": ["Inbox/Idea.md", "Projects"],
  "editor.selection": [],
  "editor.insert": ["!"],
  "editor.replaceSelection": ["Second"],
  "events.subscribe": ["change"],
  "statusBar.set": [{ id: "words", text: "12 words" }],
  "statusBar.clear": ["words"],
  "tree.decorate": [{ "Projects/Plan.md": { badge: 2 } }],
  "panels.set": [{ id: "todos", title: "Todos", blocks: [{ type: "empty", text: "None" }] }],
  "panels.clear": ["todos"],
  "storage.get": [],
  "storage.set": [{ badges: false }],
  "ui.toast": ["hi"],
  "ui.open": ["Projects/Plan.md"],
  "ui.pick": [{ items: [{ value: "a", label: "A" }] }],
  "ui.input": [{ placeholder: "Name" }],
};

describe("plugin notes API", () => {
  test("every method is covered here", () => {
    expect(Object.keys(CALLS).sort()).toEqual(Object.keys(API_METHODS).sort());
  });

  for (const [method, permission] of Object.entries(API_METHODS)) {
    if (!permission) continue;
    test(`${method} needs ${permission}`, async () => {
      const { api } = setup();
      const others = (["notes:read", "notes:write", "network"] as const).filter(
        (p) => p !== permission,
      );
      await expect(api(plugin(others), method, CALLS[method]!, RUNNING)).rejects.toMatchObject({
        code: "PermissionDenied",
      });
      await expect(
        api(plugin([permission]), method, CALLS[method]!, RUNNING),
      ).resolves.toBeDefined();
    });
  }

  test("reads return plain camelCase JSON", async () => {
    const { api } = setup();
    const p = plugin(["notes:read"]);
    const list = (await api(p, "notes.list", [{ folder: "Projects" }], RUNNING)) as {
      path: string;
    }[];
    expect(list.map((n) => n.path)).toEqual(["Projects/Plan.md"]);
    const n = (await api(p, "notes.get", ["Projects/Plan.md"], RUNNING)) as Record<string, unknown>;
    expect(n).toMatchObject({
      path: "Projects/Plan.md",
      folder: "Projects",
      title: "Plan",
      properties: { status: "draft" },
    });
    expect(n.body).toContain("First draft");
    expect(Object.keys(n)).not.toContain("backlinks");
    expect(JSON.parse(JSON.stringify(n))).toEqual(n);
    expect(await api(p, "notes.tags", [], RUNNING)).toEqual([{ tag: "work", count: 1 }]);
  });

  test("writes go through the client and show in client.get", async () => {
    const { api, client } = setup();
    const p = plugin(["notes:write"]);
    const made = (await api(
      p,
      "notes.create",
      [{ title: "Today", folder: "Journal", body: "x" }],
      RUNNING,
    )) as {
      path: string;
    };
    expect(made.path).toBe("Journal/Today.md");
    expect((await client.get("Journal/Today.md")).body).toContain("x");
    await api(p, "notes.save", ["Inbox/Idea.md", "# Idea\nchanged\n"], RUNNING);
    expect((await client.get("Inbox/Idea.md")).body).toBe("# Idea\nchanged\n");
    await api(
      p,
      "notes.setProperties",
      ["Projects/Plan.md", { set: { status: "done" }, tags: { add: ["x"] } }],
      RUNNING,
    );
    expect((await client.get("Projects/Plan.md")).properties).toMatchObject({
      status: "done",
      tags: ["x"],
    });
    expect(await api(p, "notes.move", ["Inbox/Idea.md", "/"], RUNNING)).toBe("Idea.md");
    expect((await client.get("Idea.md")).body).toBe("# Idea\nchanged\n");
  });

  test("a save to the open note goes through the editor", async () => {
    const write = vi.fn(async () => {});
    const editor: OpenNote = {
      path: "Inbox/Idea.md",
      write,
      flush: vi.fn(async () => {}),
      text: () => null,
    };
    const save = vi.fn();
    const { api, client } = setup({ openNote: (p) => (p === editor.path ? editor : null) });
    const spy = vi.spyOn(client, "save").mockImplementation(save);
    await api(plugin(["notes:write"]), "notes.save", ["Inbox/Idea.md", "new"], RUNNING);
    expect(write).toHaveBeenCalledWith("new");
    expect(spy).not.toHaveBeenCalled();
    write.mockRejectedValueOnce(new Error("conflict"));
    await expect(
      api(plugin(["notes:write"]), "notes.save", ["Inbox/Idea.md", "x"], RUNNING),
    ).rejects.toMatchObject({
      code: "Conflict",
    });
  });

  test("paths with a hidden segment are refused, so .nota stays out of reach", async () => {
    const { api } = setup();
    const p = plugin(["notes:read", "notes:write"]);
    for (const bad of [
      ".nota/hooks.toml",
      ".nota/plugins/p/manifest.md",
      "a/.hidden/x.md",
      ".x.md",
      "../x.md",
      "./x.md",
      "/abs.md",
      "a//b.md",
      "a\\b.md",
    ]) {
      await expect(api(p, "notes.get", [bad], RUNNING), bad).rejects.toMatchObject({
        code: "InvalidArgument",
      });
      await expect(api(p, "notes.save", [bad, "x"], RUNNING), bad).rejects.toMatchObject({
        code: "InvalidArgument",
      });
    }
    await expect(
      api(p, "notes.create", [{ title: "x", folder: ".nota" }], RUNNING),
    ).rejects.toMatchObject({
      code: "InvalidArgument",
    });
    await expect(
      api(p, "notes.move", ["Inbox/Idea.md", ".nota/plugins"], RUNNING),
    ).rejects.toMatchObject({
      code: "InvalidArgument",
    });
    await expect(api(p, "notes.list", [{ folder: ".nota" }], RUNNING)).rejects.toMatchObject({
      code: "InvalidArgument",
    });
    expect(checkPath("Projects/a.b/Plan.md")).toBe("Projects/a.b/Plan.md");
  });

  test("bad arguments and unknown methods are refused", async () => {
    const { api } = setup();
    const p = plugin(["notes:read", "notes:write"]);
    await expect(api(p, "notes.get", [42], RUNNING)).rejects.toMatchObject({
      code: "InvalidArgument",
    });
    await expect(api(p, "notes.delete", ["Inbox/Idea.md"], RUNNING)).rejects.toMatchObject({
      code: "UnknownMethod",
    });
    await expect(api(p, "toString", [], RUNNING)).rejects.toMatchObject({ code: "UnknownMethod" });
    await expect(api(p, "notes.get", ["Nope.md"], RUNNING)).rejects.toMatchObject({
      code: "NotFound",
    });
    await expect(api(p, "notes.list", [{ limit: -1 }], RUNNING)).rejects.toMatchObject({
      code: "InvalidArgument",
    });
  });

  test("pick and input only while a command runs, and pick is capped", async () => {
    const { api, ctx } = setup();
    const p = plugin([]);
    await expect(api(p, "ui.pick", CALLS["ui.pick"]!, { active: false })).rejects.toMatchObject({
      code: "NoCommand",
    });
    await expect(api(p, "ui.pick", CALLS["ui.pick"]!, RUNNING)).resolves.toBe("picked");
    expect(ctx.prompt).toHaveBeenCalledWith(
      { kind: "pick", items: [{ value: "a", label: "A" }] },
      p,
    );
    const many = Array.from({ length: 1001 }, (_, i) => ({ value: `${i}`, label: `${i}` }));
    await expect(api(p, "ui.pick", [{ items: many }], RUNNING)).rejects.toMatchObject({
      code: "InvalidArgument",
    });
    await api(p, "ui.input", [{ placeholder: "Name", value: "x" }], RUNNING);
    expect(ctx.prompt).toHaveBeenLastCalledWith(
      { kind: "input", placeholder: "Name", value: "x" },
      p,
    );
  });

  test("toast and open need no permission", async () => {
    const { api, ctx } = setup();
    const p = plugin([]);
    await api(p, "ui.toast", ["Done"], RUNNING);
    expect(ctx.toast).toHaveBeenCalledWith("Done", p);
    await api(p, "ui.open", ["Projects/Plan.md"], RUNNING);
    expect(ctx.open).toHaveBeenCalledWith("Projects/Plan.md");
  });
});

describe("plugin storage (AC17)", () => {
  test("get is null until set; set keeps JSON per plugin", async () => {
    const { api } = setup();
    const a = plugin([]);
    const b = { ...plugin([]), id: "other" };
    await expect(api(a, "storage.get", [], RUNNING)).resolves.toBeNull();
    await api(a, "storage.set", [{ badges: false, list: [1, 2] }], RUNNING);
    await expect(api(a, "storage.get", [], RUNNING)).resolves.toEqual({
      badges: false,
      list: [1, 2],
    });
    await expect(api(b, "storage.get", [], RUNNING)).resolves.toBeNull();
  });

  test("more than 256 KB is refused", async () => {
    const { api } = setup();
    await expect(
      api(plugin([]), "storage.set", ["x".repeat(256 << 10)], RUNNING),
    ).rejects.toMatchObject({ code: "TooLarge" });
    await api(plugin([]), "storage.set", ["x".repeat((256 << 10) - 2)], RUNNING);
  });
});
