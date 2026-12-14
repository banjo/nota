import { describe, expect, test, vi } from "vite-plus/test";
import { createHttpClient, escapePath, NotaError, type EventSourceLike } from "../src/index.ts";
import type { Note } from "../src/index.ts";
import { dispositionName } from "../src/http.ts";

const BASE = "https://nota.app.banjoanton.com";
const ROOT = `${BASE}/v1/api/vaults/Anteckningar`;

function note(over: Partial<Note> = {}): Note {
  return {
    path: "Projekt/Nota/Sync-protokoll.md",
    folder: "Projekt/Nota",
    title: "Sync-protokoll",
    tags: ["nota", "sync"],
    properties: { status: "draft" },
    modified: "2026-11-22T09:42:00Z",
    size: 120,
    version: 7,
    hash: "abc",
    body: "# Sync-protokoll\n",
    content: "---\nstatus: draft\n---\n# Sync-protokoll\n",
    backlinks: [],
    links: [],
    ...over,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** A fetch that answers from a queue and records the requests. */
function mockFetch(...responses: Response[]) {
  const fn = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const r = responses.shift();
    if (!r) throw new Error("unexpected request");
    return r;
  });
  const call = (i: number) => {
    const [url, init] = fn.mock.calls[i]!;
    const headers = new Headers(init?.headers);
    return {
      url: new URL(url instanceof Request ? url.url : url.toString()),
      method: init?.method,
      headers,
      credentials: init?.credentials,
      body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined,
    };
  };
  return { fn, call };
}

function client(f: ReturnType<typeof mockFetch>, eventSource?: (url: string) => EventSourceLike) {
  return createHttpClient({
    baseUrl: `${BASE}/`,
    vault: "Anteckningar",
    fetch: f.fn as unknown as typeof fetch,
    eventSource,
  });
}

describe("createHttpClient", () => {
  test("gives vault files a URL an <img> can load", () => {
    const c = client(mockFetch());
    expect(c.fileUrl!("Attachments/Möte 1.png")).toBe(
      `${ROOT}/files/Attachments/M%C3%B6te%201.png?protocol=1`,
    );
    expect(c.fileUrl!("skiss.png", "Projekt/Plan.md")).toBe(
      `${ROOT}/files/skiss.png?protocol=1&from=Projekt%2FPlan.md`,
    );
  });

  test("reads the first bytes of a vault file for a preview", async () => {
    const f = mockFetch(
      new Response("0123456789", { status: 200 }),
      new Response("abc", { status: 206 }),
    );
    const c = client(f);
    // A server that ignores the Range: reading stops at the limit anyway.
    const head = await c.readFile!("Attachments/a b.txt", { limit: 4 });
    expect(new TextDecoder().decode(head)).toBe("0123");
    const r = f.call(0);
    expect(r.url.pathname).toBe("/v1/api/vaults/Anteckningar/files/Attachments/a%20b.txt");
    expect(r.headers.get("Range")).toBe("bytes=0-3");
    expect(r.credentials).toBe("include");
    expect(new TextDecoder().decode(await c.readFile!("clip.pdf"))).toBe("abc");
    expect(f.call(1).headers.get("Range")).toBeNull();
  });

  test("downloads a vault file under its own name", async () => {
    const clicked: { href: string; download: string }[] = [];
    const a = {
      href: "",
      download: "",
      rel: "",
      click() {
        clicked.push({ href: this.href, download: this.download });
      },
    };
    vi.stubGlobal("document", { createElement: (tag: string) => (tag === "a" ? a : undefined) });
    try {
      const c = client(mockFetch());
      expect(await c.openFile!("Attachments/a b.pdf")).toEqual({ revealed: false });
      expect(clicked).toEqual([
        {
          href: `${ROOT}/files/Attachments/a%20b.pdf?protocol=1&download=1`,
          download: "a b.pdf",
        },
      ]);
      expect(a.rel).toBe("noopener");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("uploads a pasted image as is", async () => {
    const f = mockFetch(json({ path: "Attachments/Pasted image 1.png" }, 201));
    const blob = new Blob(["PNG"], { type: "image/png" });
    expect(await client(f).attach!("Pasted image 1.png", blob)).toBe(
      "Attachments/Pasted image 1.png",
    );
    const c = f.call(0);
    expect(c.method).toBe("POST");
    expect(c.url.toString()).toBe(`${ROOT}/attachments?name=Pasted+image+1.png`);
    expect(c.headers.get("Content-Type")).toBe("image/png");
    expect(c.headers.get("Nota-Client")).toBe("web");
    expect(f.fn.mock.calls[0]![1]!.body).toBe(blob);
  });

  test("sends the protocol, CSRF and credentials on every request", async () => {
    const f = mockFetch(json({ inbox: "Inbox", folders: [], notes: [], cursor: 3 }));
    const tree = await client(f).tree();
    expect(tree.cursor).toBe(3);
    const c = f.call(0);
    expect(c.url.toString()).toBe(`${ROOT}/tree`);
    expect(c.method).toBe("GET");
    expect(c.credentials).toBe("include");
    expect(c.headers.get("Nota-Protocol")).toBe("1");
    expect(c.headers.get("Nota-Client")).toBe("web");
  });

  test("escapes note paths segment by segment", async () => {
    const f = mockFetch(json(note({ path: "Hem/Möte om jul & nyår.md" })));
    await client(f).get("Hem/Möte om jul & nyår.md");
    expect(f.call(0).url.pathname).toBe(
      "/v1/api/vaults/Anteckningar/notes/Hem/M%C3%B6te%20om%20jul%20%26%20ny%C3%A5r.md",
    );
    expect(escapePath("a/b c/d?.md")).toBe("a/b%20c/d%3F.md");
  });

  test("builds list and search queries", async () => {
    const f = mockFetch(json({ notes: [note()], count: 1 }), json({ notes: [], count: 0 }));
    const c = client(f);
    await c.list({
      folder: "Projekt",
      where: ["status=draft", "prio!=1"],
      sort: "updated desc",
      limit: 20,
    });
    const q = f.call(0).url.searchParams;
    expect(q.get("folder")).toBe("Projekt");
    expect(q.getAll("where")).toEqual(["status=draft", "prio!=1"]);
    expect(q.get("sort")).toBe("updated desc");
    expect(q.get("limit")).toBe("20");
    expect(q.has("tag")).toBe(false);
    await c.search("kimchi", { tag: "recept" });
    const s = f.call(1);
    expect(s.url.pathname).toBe("/v1/api/vaults/Anteckningar/search");
    expect(s.url.searchParams.get("q")).toBe("kimchi");
    expect(s.url.searchParams.get("tag")).toBe("recept");
    // An empty query never reaches the server (it would be a 400).
    expect(await c.search("   ")).toEqual([]);
    expect(f.fn).toHaveBeenCalledTimes(2);
  });

  test("saves the body with Base-Version", async () => {
    const saved = note({ version: 8, body: "# Sync-protokoll\n\nNy text.\n" });
    const f = mockFetch(json(saved));
    const r = await client(f).save(saved.path, saved.body, { version: 7, hash: "abc" });
    expect(r).toEqual({ conflict: false, note: saved });
    const c = f.call(0);
    expect(c.method).toBe("PUT");
    expect(c.headers.get("Base-Version")).toBe("7");
    expect(c.headers.get("Content-Type")).toBe("application/json");
    expect(c.body).toEqual({ body: saved.body });
  });

  test("turns a version mismatch into a conflict with the current note", async () => {
    const current = note({ version: 9, body: "# Sync-protokoll\n\nFrån telefonen.\n" });
    const f = mockFetch(
      json({ code: "version_mismatch", message: "base 7 is not the current version 9" }, 409),
      json(current),
    );
    const r = await client(f).save(current.path, "mine", { version: 7, hash: "abc" });
    expect(r).toEqual({ conflict: true, current });
    expect(f.call(1).method).toBe("GET");
  });

  test("a save without a base writes over the current version", async () => {
    const f = mockFetch(json(note({ version: 9 })), json(note({ version: 10 })));
    const r = await client(f).save("Projekt/Nota/Sync-protokoll.md", "mine");
    expect(r.conflict).toBe(false);
    expect(f.call(1).headers.get("Base-Version")).toBe("9");
  });

  test("patches properties and tags", async () => {
    const f = mockFetch(json(note({ properties: { status: "done" } })));
    const r = await client(f).patch("Projekt/Plan.md", {
      set: { status: "done" },
      tags: { add: ["viktigt"] },
    });
    expect(r.conflict).toBe(false);
    const c = f.call(0);
    expect(c.method).toBe("PATCH");
    expect(c.headers.has("Base-Version")).toBe(false);
    expect(c.body).toEqual({ set: { status: "done" }, tags: { add: ["viktigt"] } });
  });

  test("creates, moves, renames and deletes", async () => {
    const f = mockFetch(
      json(note({ path: "Inbox/Ringa elbolaget.md" }), 201),
      json({
        from: "Inbox/Ringa elbolaget.md",
        path: "Hem/Ringa elbolaget.md",
        version: 12,
        links: { count: 1, notes: [{ path: "Att göra.md", links: 1 }] },
      }),
      json({ from: "Hem/Ringa elbolaget.md", path: "Hem/Elbolaget.md", version: 13 }),
      json({}, 204),
    );
    const c = client(f);
    await c.create({ body: "Ringa elbolaget om fakturan", tags: ["hem"] });
    expect(f.call(0).body).toEqual({ body: "Ringa elbolaget om fakturan", tags: ["hem"] });
    expect(await c.move("Inbox/Ringa elbolaget.md", "Hem")).toEqual({
      from: "Inbox/Ringa elbolaget.md",
      path: "Hem/Ringa elbolaget.md",
      links: { count: 1, notes: [{ path: "Att göra.md", links: 1 }] },
    });
    expect(f.call(1).body).toEqual({ path: "Inbox/Ringa elbolaget.md", folder: "Hem" });
    await c.rename("Hem/Ringa elbolaget.md", "Hem/Elbolaget.md");
    expect(f.call(2).body).toEqual({ path: "Hem/Ringa elbolaget.md", to: "Hem/Elbolaget.md" });
    await c.remove("Hem/Elbolaget.md");
    expect(f.call(3).method).toBe("DELETE");
  });

  test("renames a folder through its own route", async () => {
    const f = mockFetch(json({ from: "Hem", path: "Hus" }));
    const c = client(f);
    // A server from before link updates sends no links.
    expect(await c.renameFolder("Hem", "Hus")).toEqual({
      from: "Hem",
      path: "Hus",
      links: { count: 0, notes: [] },
    });
    expect(f.call(0).url.pathname).toBe("/v1/api/vaults/Anteckningar/folders/rename");
    expect(f.call(0).body).toEqual({ path: "Hem", to: "Hus" });
  });

  test("maps history entries and restores", async () => {
    const f = mockFetch(
      json({
        path: "Plan.md",
        versions: [
          {
            path: "Plan.md",
            version: 4,
            hash: "h",
            size: 3,
            deleted: false,
            kind: "note",
            device_id: "web",
            modified_at: "2026-11-22T10:00:00Z",
          },
        ],
      }),
      json({ path: "Plan.md", version: 5 }),
    );
    const c = client(f);
    expect(await c.history("Plan.md")).toEqual([
      {
        path: "Plan.md",
        version: 4,
        hash: "h",
        size: 3,
        deleted: false,
        device: "web",
        modifiedAt: "2026-11-22T10:00:00Z",
        movedFrom: undefined,
      },
    ]);
    await c.restore("Plan.md", 4);
    expect(f.call(1).url.pathname).toBe("/v1/api/vaults/Anteckningar/history/Plan.md/restore");
    expect(f.call(1).body).toEqual({ version: 4 });
  });

  test("shares, changes and unshares a note", async () => {
    const share = {
      id: "abc",
      path: "Projekt/Mål.md",
      url: `${BASE}/s/abc`,
      password: true,
      created: "2026-11-26T10:00:00Z",
      updated: "2026-11-26T10:00:00Z",
    };
    const f = mockFetch(json([share]), json(share), json(null, 204));
    const c = client(f);
    expect(await c.shares!.list()).toEqual([share]);
    expect(f.call(0).url.pathname).toBe("/v1/api/vaults/Anteckningar/shares");
    expect(await c.shares!.put("Projekt/Mål.md", { password: "hemligt" })).toEqual(share);
    expect(f.call(1).method).toBe("PUT");
    expect(f.call(1).url.pathname).toBe("/v1/api/vaults/Anteckningar/shares/Projekt/M%C3%A5l.md");
    expect(f.call(1).body).toEqual({ password: "hemligt" });
    await c.shares!.remove("Projekt/Mål.md");
    expect(f.call(2).method).toBe("DELETE");
  });

  test("deletes into the trash and restores from it", async () => {
    const f = mockFetch(
      json({ path: "Plan.md", version: 5, deleted: true }),
      json({
        items: [{ id: "Plan.md", path: "Plan.md", deletedAt: "2026-11-22T10:00:00Z", size: 3 }],
      }),
      json({ path: "Plan.md", version: 4, content: "# P\n" }),
      json({ path: "Arkiv/Plan.md" }),
    );
    const c = client(f);
    expect(await c.remove("Plan.md")).toBe("Plan.md");
    expect((await c.trash())[0]?.id).toBe("Plan.md");
    expect(await c.trashNote("Plan.md")).toBe("# P\n");
    expect(f.call(2).url.pathname).toBe("/v1/api/vaults/Anteckningar/trash/Plan.md");
    expect(await c.restoreTrash("Plan.md", "Arkiv")).toBe("Arkiv/Plan.md");
    expect(f.call(3).body).toEqual({ id: "Plan.md", folder: "Arkiv" });
    expect("purgeTrash" in c).toBe(false);
  });

  test("fetches one version's content; a delete has none", async () => {
    const f = mockFetch(
      json({ path: "Plan.md", version: 4, content: "# Plan\n" }),
      json({ path: "Plan.md", version: 5, deleted: true }),
    );
    const c = client(f);
    expect(await c.historyVersion("Plan.md", 4)).toBe("# Plan\n");
    expect(f.call(0).url.pathname).toBe("/v1/api/vaults/Anteckningar/history/Plan.md");
    expect(f.call(0).url.searchParams.get("version")).toBe("4");
    expect(await c.historyVersion("Plan.md", 5)).toBeNull();
  });

  test("maps plugins and their code field by field", async () => {
    const f = mockFetch(
      json({
        plugins: [
          {
            id: "daily",
            name: "Daily note",
            apiVersion: 1,
            main: "main.js",
            permissions: ["notes:read", "notes:write"],
            activation: "startup",
            contributes: {
              themes: [],
              commands: [{ id: "today", title: "Daily note", icon: "calendar", extra: 1 }],
            },
            hash: "ab".repeat(32),
            dir: ".nota/plugins/daily",
            unknown_field: "dropped",
          },
          { id: "zz", dir: ".nota/plugins/zz", error: "broken" },
        ],
      }),
      json({ hash: "ab".repeat(32), code: "nota.command('today', () => {})" }),
    );
    const c = client(f);
    expect(await c.plugins()).toEqual([
      {
        id: "daily",
        name: "Daily note",
        apiVersion: 1,
        main: "main.js",
        permissions: ["notes:read", "notes:write"],
        activation: "startup",
        contributes: {
          themes: [],
          commands: [{ id: "today", title: "Daily note", icon: "calendar" }],
        },
        hash: "ab".repeat(32),
        dir: ".nota/plugins/daily",
      },
      {
        id: "zz",
        name: "zz",
        contributes: { themes: [] },
        dir: ".nota/plugins/zz",
        error: "broken",
      },
    ]);
    expect(await c.pluginCode("daily")).toEqual({
      hash: "ab".repeat(32),
      code: "nota.command('today', () => {})",
    });
    expect(f.call(1).url.pathname).toBe("/v1/api/vaults/Anteckningar/plugins/daily/code");
  });

  test("a plugin's storage: GET and PUT …/plugins/{id}/data", async () => {
    const f = mockFetch(
      json({ data: { badges: false } }),
      json({ data: { n: 1 } }),
      json({ data: null }),
    );
    const c = client(f);
    expect(await c.pluginData!("wc")).toEqual({ badges: false });
    expect(f.call(0).url.pathname).toBe("/v1/api/vaults/Anteckningar/plugins/wc/data");
    await c.setPluginData!("wc", { n: 1 });
    expect(f.call(1).method).toBe("PUT");
    expect(f.call(1).body).toEqual({ data: { n: 1 } });
    expect(await c.pluginData!("wc")).toBeNull();
  });

  test("throws NotaError with the API's code", async () => {
    const f = mockFetch(json({ code: "not_found", message: "no note Saknas.md" }, 404));
    const err = await client(f)
      .get("Saknas.md")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotaError);
    expect(err).toMatchObject({ code: "not_found", status: 404, message: "no note Saknas.md" });
  });

  test("subscribes to the SSE change stream", async () => {
    const listeners = new Map<string, (e: { data: string }) => void>();
    const close = vi.fn();
    const urls: string[] = [];
    const es = (url: string): EventSourceLike => {
      urls.push(url);
      return { addEventListener: (t, l) => listeners.set(t, l), close };
    };
    const onChange = vi.fn();
    const off = client(mockFetch(), es).subscribe(onChange);
    expect(urls).toEqual([`${ROOT}/events?protocol=1`]);
    listeners.get("change")!({ data: '{"cursor":13}' });
    expect(onChange).toHaveBeenCalledWith({ paths: [] });
    off();
    expect(close).toHaveBeenCalled();
  });

  test("exposes the open vault only when the web app can switch", () => {
    const openVault = vi.fn();
    const c = createHttpClient({ baseUrl: BASE, vault: "Work", openVault });
    expect(c.serverVault?.name).toBe("Work");
    c.serverVault?.open("Notes");
    expect(openVault).toHaveBeenCalledWith("Notes");
    expect(createHttpClient({ baseUrl: BASE, vault: "Work" }).serverVault).toBeUndefined();
  });
});

describe("export", () => {
  test("reads the file name of a download", () => {
    expect(dispositionName("attachment; filename=Plan.html")).toBe("Plan.html");
    expect(dispositionName('attachment; filename="Min plan.md"')).toBe("Min plan.md");
    expect(dispositionName("attachment; filename*=utf-8''M%C3%A5l%20och%20plan.zip")).toBe(
      "Mål och plan.zip",
    );
    expect(dispositionName(null)).toBeUndefined();
  });

  test("downloads an export under the name the server gives it", async () => {
    const res = new Response("<!doctype html>", {
      headers: {
        "Content-Type": "text/html",
        "Content-Disposition": "attachment; filename*=utf-8''M%C3%A5l.html",
      },
    });
    const f = mockFetch(res);
    const clicked: string[] = [];
    const a = {
      style: {},
      href: "",
      download: "",
      click: () => void clicked.push(a.download),
      remove() {},
    };
    vi.stubGlobal("document", { createElement: () => a, body: { append() {} } });
    try {
      const c = client(f);
      const theme = { mode: "dark" };
      expect(await c.export!.save({ path: "Mål.md", format: "html", theme })).toBe("Mål.html");
      expect(f.call(0).method).toBe("POST");
      expect(f.call(0).url.pathname).toBe("/v1/api/vaults/Anteckningar/export");
      expect(f.call(0).body).toEqual({ path: "Mål.md", format: "html", theme });
      expect(clicked).toEqual(["Mål.html"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("views", () => {
  test("carry expand from the API", async () => {
    const f = mockFetch(
      json({
        views: [
          { id: "hubs", name: "Hubs", expand: "folder", file: ".nota/views/hubs.yaml", count: 3 },
          { id: "drafts", name: "Drafts", file: ".nota/views/drafts.yaml", count: 1 },
        ],
      }),
    );
    const vs = await client(f).views();
    expect(f.call(0).url.pathname).toBe("/v1/api/vaults/Anteckningar/views");
    expect(vs.map((v) => [v.id, v.expand])).toEqual([
      ["hubs", "folder"],
      ["drafts", undefined],
    ]);
  });
});
