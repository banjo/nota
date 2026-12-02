import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { describe, expect, test } from "vite-plus/test";
import { buildDts, OUTPUTS } from "../scripts/dts.ts";

// nota-plugin.d.ts is generated from src/ and committed where users get
// it (scripts/dts.ts). NOTA_UPDATE_DTS=1 rewrites the copies.

const root = new URL("../../../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");
const dts = () =>
  buildDts(read("packages/plugin-api/src/index.ts"), read("packages/plugin-api/src/protocol.ts"));

describe("nota-plugin.d.ts", () => {
  test("every committed copy matches packages/plugin-api/src", () => {
    const want = dts();
    for (const out of OUTPUTS) {
      if (process.env.NOTA_UPDATE_DTS) {
        mkdirSync(new URL(out.slice(0, out.lastIndexOf("/") + 1), root), { recursive: true });
        writeFileSync(new URL(out, root), want);
      }
      let got = "";
      try {
        got = read(out);
      } catch {
        // missing: stale
      }
      expect(
        got,
        `${out} is stale: run NOTA_UPDATE_DTS=1 bunx vp test in packages/plugin-api`,
      ).toBe(want);
    }
  });

  test("declares the global nota with every part of API v1, nothing exported", () => {
    const d = dts();
    expect(d).toContain("declare const nota: NotaPlugin.Nota;");
    for (const part of ["log: Log", "notes: {", "events: {", "editor: {", "statusBar: {"])
      expect(d).toContain(part);
    for (const part of ["tree: {", "panels: {", "storage: {", "ui: {", "type ErrorCode"])
      expect(d).toContain(part);
    expect(d).not.toMatch(/^\s*(import|export)\b/m);
  });
});

/**
 * Type-checks a main.js against the d.ts with the scaffold's jsconfig, the
 * way an editor does: tsc -p on a folder laid out like a new plugin.
 */
function typeCheck(main: string): string[] {
  const dir = mkdtempSync(`${tmpdir()}/nota-dts-`);
  writeFileSync(`${dir}/main.js`, main);
  writeFileSync(`${dir}/nota-plugin.d.ts`, dts());
  writeFileSync(`${dir}/jsconfig.json`, read("internal/plugins/scaffold/jsconfig.json"));
  const tsc = new URL("../node_modules/.bin/tsc", import.meta.url).pathname;
  try {
    execFileSync(tsc, ["-p", "jsconfig.json", "--pretty", "false"], { encoding: "utf8", cwd: dir });
    return [];
  } catch (err) {
    const out = String((err as { stdout?: string }).stdout ?? err);
    return out.split("\n").filter(Boolean);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("main.js type-checks against nota-plugin.d.ts with the scaffold's jsconfig", () => {
  test("the scaffold of `nota plugins new`", () => {
    expect(typeCheck(read("internal/plugins/scaffold/main.js"))).toEqual([]);
  });

  for (const ex of readdirSync(new URL("examples/plugins/", root)).sort()) {
    test(`examples/plugins/${ex}`, () => {
      expect(typeCheck(read(`examples/plugins/${ex}/main.js`))).toEqual([]);
    });
  }

  test("a wrong call is an error, so the check is real", () => {
    const errs = typeCheck(`nota.ui.toast(1);\nnota.notes.remove("A.md");\n`);
    expect(errs.join("\n")).toMatch(/main\.js\(1,15\).*number.*string/);
    expect(errs.join("\n")).toMatch(/main\.js\(2,12\).*remove/);
  });
});
