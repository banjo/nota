// Builds nota-plugin.d.ts: the plugin API v1 as one self-contained file
// for plugin authors, with an ambient `declare const nota`. It is made
// from src/index.ts (and ErrorCode from src/protocol.ts) by text, so the
// types users get are the ones the app is built against.
//
// After changing the API run `NOTA_UPDATE_DTS=1 bunx vp test` in
// packages/plugin-api: it rewrites every copy (OUTPUTS). Without it,
// tests/dts.test.ts fails while one is stale.

/** Where the file is committed, relative to the repo root. */
export const OUTPUTS = [
  // `nota plugins new` copies it into a new plugin (go:embed).
  "internal/plugins/scaffold/nota-plugin.d.ts",
  // A stable URL: https://nota.banjoanton.com/plugins/nota-plugin.d.ts
  "apps/landing/public/plugins/nota-plugin.d.ts",
];

const HEADER = `// Nota plugin API v1: types for a plugin's main.js.
// Generated from packages/plugin-api in the Nota repository; do not edit.
// https://nota.banjoanton.com/plugins/nota-plugin.d.ts
//
// Put this file next to main.js with a jsconfig.json that has
// "checkJs": true (\`nota plugins new\` makes both), and your editor
// checks main.js against the API with no build step. The global \`nota\`
// is the whole API; the guide is docs/plugins.md, the reference
// docs/plugin-api.md.
`;

function cut(src: string, start: string, end: string): string {
  const i = src.indexOf(start);
  if (i < 0) throw new Error(`dts: ${JSON.stringify(start)} not found`);
  const j = src.indexOf(end, i);
  if (j < 0) throw new Error(`dts: ${JSON.stringify(end)} not found`);
  return src.slice(i, j + end.length);
}

/** The d.ts text for the sources of src/index.ts and src/protocol.ts. */
export function buildDts(index: string, protocol: string): string {
  // index.ts from its first declaration to definePlugin (a runtime helper
  // for bundlers, not part of the global API).
  const first = index.indexOf("export type Properties");
  const helper = index.indexOf("/** Runs setup with the sandbox's `nota`. */");
  if (first < 0 || helper < 0) throw new Error("dts: index.ts changed shape");
  const errorCode = cut(protocol, "/** Error codes", ";");
  const body = `${index.slice(first, helper).trimEnd()}\n\n${errorCode}\n`
    .replace(/^export (interface|type) /gm, "$1 ")
    .split("\n")
    .map((l) => (l ? `  ${l}` : l))
    .join("\n");
  return (
    `${HEADER}\n` +
    `declare namespace NotaPlugin {\n${body}}\n\n` +
    `/** Nota's plugin API: the one global of a plugin's Worker. */\n` +
    `declare const nota: NotaPlugin.Nota;\n`
  );
}
