import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    // Generated: mygo.ts by `mygo generate`, the schema by internal/settings,
    // nota-plugin.d.ts by packages/plugin-api/scripts/dts.ts.
    ignorePatterns: [
      "**/src/mygo.ts",
      "docs/**",
      "apps/landing/public/settings.schema.json",
      "**/nota-plugin.d.ts",
    ],
  },
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
    ignorePatterns: ["**/src/mygo.ts", "**/build/**", "**/.mygo/**", "**/nota-plugin.d.ts"],
  },
  run: {
    cache: true,
  },
});
