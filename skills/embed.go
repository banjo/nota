// Package skills embeds the agent skill in skills/nota, so the binary can
// print it with `nota guide`.
package skills

import "embed"

// FS holds nota/SKILL.md and nota/references/*.md.
//
//go:embed nota
var FS embed.FS
