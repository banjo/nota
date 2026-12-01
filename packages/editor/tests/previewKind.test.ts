import { describe, expect, test } from "vite-plus/test";
import fixture from "../../../internal/vault/testdata/preview-types.json";
import { previewKind } from "../src/index.ts";

// Shared with Go's vault.PreviewType, so both sides agree on what previews.
describe("previewKind", () => {
  test("follows the shared table (preview-types.json)", () => {
    let n = 0;
    for (const [kind, names] of Object.entries(fixture.kinds as Record<string, string[]>))
      for (const name of names) {
        n++;
        expect(previewKind(name) ?? "", name).toBe(kind);
      }
    expect(n).toBeGreaterThan(30);
  });

  test("reads the name of a path or link", () => {
    expect(previewKind("../Attachments/a%20b.pdf")).toBe("pdf");
    expect(previewKind("x/clip.mp4#t=10")).toBe("video");
    expect(previewKind(".csv")).toBeUndefined();
  });
});
