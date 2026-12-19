import { describe, expect, test, vi } from "vite-plus/test";
import { createHttpClient } from "../src/http.ts";
import { createMygoClient, type MygoBindings } from "../src/mygo.ts";
import { fromViewSpec, toViewInfo, type RawViewInfo } from "../src/views.ts";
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

describe("new views and layouts", () => {
  test("fromViewSpec maps field by field to snake_case", () => {
    expect(
      fromViewSpec({ name: "Plans", where: { type: "plan" }, layout: "board", groupBy: "status" }),
    ).toEqual({ name: "Plans", where: { type: "plan" }, layout: "board", group_by: "status" });
    expect(fromViewSpec({ name: "X", where: {}, tag: "" })).toEqual({ name: "X" });
  });

  test("the web client posts the spec and maps the view back", async () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({
        method: init.method!,
        path: new URL(url).pathname,
        body: JSON.parse(init.body as string),
      });
      return json(raw);
    });
    const c = createHttpClient({
      baseUrl: "https://nota.example.com",
      vault: "V",
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    expect(
      await c.createView!({
        name: "Plans",
        where: { type: "plan" },
        layout: "board",
        groupBy: "status",
      }),
    ).toEqual(mapped);
    expect(await c.setViewLayout!("plans", "board", "status")).toEqual(mapped);
    await c.setViewLayout!("plans", "list");
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/v1/api/vaults/V/views",
        body: { name: "Plans", where: { type: "plan" }, layout: "board", group_by: "status" },
      },
      {
        method: "PUT",
        path: "/v1/api/vaults/V/views/plans/layout",
        body: { layout: "board", group_by: "status" },
      },
      { method: "PUT", path: "/v1/api/vaults/V/views/plans/layout", body: { layout: "list" } },
    ]);
  });

  test("the desktop client calls the bindings and maps the view back", async () => {
    const createView = vi.fn(async () => raw);
    const setViewLayout = vi.fn(async () => raw);
    const c = createMygoClient({
      Vault: { createView, setViewLayout } as unknown as MygoBindings["Vault"],
      Account: {} as MygoBindings["Account"],
      Desktop: {} as MygoBindings["Desktop"],
      events: {
        changed: { on: () => () => {} },
        syncStatus: { on: () => () => {} },
        account: { on: () => () => {} },
        command: { on: () => () => {} },
      },
    });
    expect(await c.createView!({ name: "Plans", groupBy: "status", layout: "board" })).toEqual(
      mapped,
    );
    expect(createView).toHaveBeenCalledWith({ name: "Plans", layout: "board", group_by: "status" });
    expect(await c.setViewLayout!("plans", "list")).toEqual(mapped);
    expect(setViewLayout).toHaveBeenCalledWith("plans", "list", "");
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
