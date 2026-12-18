// Which embedded files preview inline, by extension. Mirrors Go's
// vault.PreviewType; both read internal/vault/testdata/preview-types.json
// in their tests.

export type PreviewKind = "pdf" | "text" | "csv" | "audio" | "video" | "html";

const TEXT = [
  "txt",
  "log",
  "json",
  "jsonl",
  "yaml",
  "yml",
  "toml",
  "xml",
  "ini",
  "conf",
  "cfg",
  "diff",
  "patch",
  "sql",
  "css",
  "scss",
  "js",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "jsx",
  "go",
  "py",
  "rb",
  "rs",
  "java",
  "kt",
  "swift",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "php",
  "lua",
  "sh",
  "zsh",
  "fish",
];

const KINDS: Record<string, PreviewKind> = {
  pdf: "pdf",
  csv: "csv",
  tsv: "csv",
  html: "html",
  htm: "html",
  mp3: "audio",
  m4a: "audio",
  wav: "audio",
  ogg: "audio",
  flac: "audio",
  mp4: "video",
  m4v: "video",
  webm: "video",
  mov: "video",
  ...Object.fromEntries(TEXT.map((e) => [e, "text" as const])),
};

/** How an embedded file previews, by its extension; undefined: it stays a chip. */
export function previewKind(name: string): PreviewKind | undefined {
  const clean = name.replace(/[?#].*$/, "");
  const base = clean.slice(clean.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return undefined;
  return KINDS[base.slice(dot + 1).toLowerCase()];
}
