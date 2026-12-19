import { describe, expect, test, vi } from "vite-plus/test";
import { createHttpClient } from "../src/http.ts";
import { createMygoClient, type MygoBindings } from "../src/mygo.ts";
import { toViewInfo, type RawViewInfo } from "../src/views.ts";
import type { NoteInfo, ViewInfo } from "../src/types.ts";

const raw: RawViewInfo = {
  id: "plans",
  name: "Plans",
  icon: "list-check",
  where: { type: "plan" },
  sort: "updated desc",
  layout: "board",
  group_by: "status",
  columns: [{ value: "draft" }, { value: "active", label: "In progress" }],
  hidden: ["dropped", "none"],
  card: ["parent", "progress"],
  file: ".nota/views/plans.yaml",
  count: 4,
  warnings: ['unknown key "lanes" (ignored)'],
};

const mapped: ViewInfo = {
  id: "plans",
  name: "Plans",
  icon: "list-check",
  where: { type: "plan" },
  sort: "updated desc",
  layout: "board",
  groupBy: "status",
  columns: [{ value: "draft" }, { value: "active", label: "In progress" }],
  hidden: ["dropped", "none"],
  card: ["parent", "progress"],
  file: ".nota/views/plans.yaml",
  count: 4,
  warnings: ['unknown key "lanes" (ignored)'],
};

const note: NoteInfo = {
  path: "Work/Plans/Board.md",
  folder: "Work/Plans",
  title: "Board",
  tags: [],
  properties: { type: "plan", status: "active" },
  modified: "2026-12-19T09:00:00Z",
  size: 10,
  tasks: { open: 2, done: 1 },
  parent: { path: "Work/Work.md", title: "Work" },
};

describe("toViewInfo", () => {
  test("maps the board keys field by field to camelCase", () => {
    expect(toViewInfo(raw)).toEqual(mapped);
    expect(toViewInfo(raw)).not.toHaveProperty("group_by");
  });

  test("leaves unset and empty keys out", () => {
    const v = toViewInfo({
      id: "d",
      name: "Drafts",
      file: ".nota/views/d.yaml",
      count: 0,
      columns: null,
      hidden: [],
      warnings: null,
    });
    expect(v).toEqual({ id: "d", name: "Drafts", file: ".nota/views/d.yaml", count: 0 });
  });
});

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
}

describe("the web client", () => {
  test("maps views and passes task counts and parents through", async () => {
    const responses = [json({ views: [raw] }), json({ notes: [note] })];
    const fetch = vi.fn(async () => responses.shift()!);
    const c = createHttpClient({
      baseUrl: "https://nota.example.com",
      vault: "V",
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    expect(await c.views()).toEqual([mapped]);
    const [n] = await c.list({ view: "plans" });
    expect(n?.tasks).toEqual({ open: 2, done: 1 });
    expect(n?.parent).toEqual({ path: "Work/Work.md", title: "Work" });
  });
});

describe("the desktop client", () => {
  test("maps views from the bindings", async () => {
    const b = {
      Vault: {
        views: vi.fn(async () => [raw]),
        list: vi.fn(async () => [note]),
      } as unknown as MygoBindings["Vault"],
      Account: {} as MygoBindings["Account"],
      Desktop: {} as MygoBindings["Desktop"],
      events: {
        changed: { on: () => () => {} },
        syncStatus: { on: () => () => {} },
        account: { on: () => () => {} },
        command: { on: () => () => {} },
      },
    } satisfies MygoBindings;
    const c = createMygoClient(b);
    expect(await c.views()).toEqual([mapped]);
    expect((await c.list({ view: "plans" }))[0]?.tasks).toEqual({ open: 2, done: 1 });
  });
});
