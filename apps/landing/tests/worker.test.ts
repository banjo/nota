import { describe, expect, test } from "vite-plus/test";
// @ts-expect-error: the worker is plain JS, uploaded as is.
import worker from "../public/_worker.js";

// The Pages worker in front of the landing and the web app: every /app
// path is the app's shell, except the app's real files.

/** The uploaded files, as Pages' ASSETS binding serves them. */
const files: Record<string, { body: string; type: string }> = {
  "/": { body: "landing", type: "text/html" },
  "/app/": { body: "app shell", type: "text/html" },
  "/app/assets/index-abc.js": { body: "console.log(1)", type: "text/javascript" },
  "/app/favicon.svg": { body: "<svg/>", type: "image/svg+xml" },
  "/og.png": { body: "png", type: "image/png" },
};

const env = {
  ASSETS: {
    async fetch(input: Request | string) {
      const path = new URL(typeof input === "string" ? input : input.url).pathname;
      // Pages answers a missing file with the landing, not a 404.
      const f = files[path] ?? files["/"]!;
      return new Response(f.body, { headers: { "content-type": f.type } });
    },
  },
};

const get = async (path: string, method = "GET") => {
  const res: Response = await worker.fetch(
    new Request(`https://nota.example${path}`, { method }),
    env,
  );
  return { type: res.headers.get("content-type") ?? "", body: await res.text() };
};

describe("the Pages worker", () => {
  test.each([
    "/app",
    "/app/",
    "/app/n/a.b",
    "/app/n/M%C3%B6te%20v1.2",
    "/app/n/Projekt/C%23%20100%25%20%3F",
    "/app/f/Projekt",
    "/app/settings",
    "/app/signup",
    "/app/connect",
    "/app/devices",
    "/app/n/notes.md",
    "/app/assets",
  ])("%s gets the app's shell", async (path) => {
    const r = await get(path);
    expect(r.body).toBe("app shell");
    expect(r.type).toBe("text/html; charset=utf-8");
  });

  test("the bundle and the favicon are served as uploaded", async () => {
    expect(await get("/app/assets/index-abc.js")).toEqual({
      body: "console.log(1)",
      type: "text/javascript",
    });
    expect(await get("/app/favicon.svg")).toEqual({ body: "<svg/>", type: "image/svg+xml" });
  });

  test("the landing and its files are left alone", async () => {
    expect((await get("/")).body).toBe("landing");
    expect((await get("/og.png")).type).toBe("image/png");
    expect((await get("/application")).body).toBe("landing");
  });

  test("HEAD gets the shell's headers without a body", async () => {
    const r = await get("/app/n/a.b", "HEAD");
    expect(r).toEqual({ type: "text/html; charset=utf-8", body: "" });
  });
});
