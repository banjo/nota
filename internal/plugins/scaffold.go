package plugins

import _ "embed"

// TypesDTS is nota-plugin.d.ts: the plugin API's types for a plugin's
// main.js, generated from packages/plugin-api (scripts/dts.ts, whose test
// keeps this copy in sync). `nota plugins new` writes it into a new plugin.
//
//go:embed scaffold/nota-plugin.d.ts
var TypesDTS []byte
