import { describe, expect, test } from "vite-plus/test";
import { createHtmlTrust, HTML_TRUST_KEY, htmlEmbeds } from "../src/lib/htmlTrust.ts";
import { SETTING_KEYS } from "../src/settings/keys.ts";

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  } as unknown as Storage & { data: Map<string, string> };
}

const H1 = "a".repeat(64);
const H2 = "b".repeat(64);

describe("HTML trust", () => {
  test("allows a file's scripts at its hash only", () => {
    const t = createHtmlTrust(() => "desktop:/v", fakeStorage());
    expect(t.allowed("A/p.html", H1)).toBe(false);
    t.set("A/p.html", H1, true);
    expect(t.allowed("A/p.html", H1)).toBe(true);
    expect(t.allowed("A/p.html", H2)).toBe(false);
    expect(t.allowed("A/q.html", H1)).toBe(false);
  });

  test("keeps vaults apart", () => {
    const s = fakeStorage();
    createHtmlTrust(() => "desktop:/v", s).set("p.html", H1, true);
    expect(createHtmlTrust(() => "desktop:/w", s).allowed("p.html", H1)).toBe(false);
    expect(createHtmlTrust(() => "desktop:/v", s).allowed("p.html", H1)).toBe(true);
  });

  test("stops, and leaves nothing behind", () => {
    const s = fakeStorage();
    const t = createHtmlTrust(() => "desktop:/v", s);
    t.set("p.html", H1, true);
    t.set("p.html", H1, false);
    expect(t.allowed("p.html", H1)).toBe(false);
    expect(s.data.get(HTML_TRUST_KEY)).toBe("{}");
  });

  test("runs nothing before the vault is known", () => {
    const s = fakeStorage();
    const t = createHtmlTrust(() => null, s);
    t.set("p.html", H1, true);
    expect(t.allowed("p.html", H1)).toBe(false);
    expect(s.data.size).toBe(0);
  });

  test("never syncs", () => {
    expect(SETTING_KEYS.map((k) => k.storage)).not.toContain(HTML_TRUST_KEY);
  });
});

describe("htmlEmbeds", () => {
  test("finds embedded HTML files, not links or other files", () => {
    const body = [
      "![[proto.html]] and ![[Kalender v2.HTM|wide]]",
      "![shot](../Attachments/a%20b.html) and [link](c.html)",
      "![[d.pdf]] ![[e.html.md]] ![[f.html#x]]",
    ].join("\n");
    expect(htmlEmbeds(body)).toEqual([
      { src: "proto.html", wiki: true },
      { src: "Kalender v2.HTM", wiki: true },
      { src: "../Attachments/a%20b.html", wiki: false },
      { src: "f.html", wiki: true },
    ]);
  });
});
