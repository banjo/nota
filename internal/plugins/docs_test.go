package plugins

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// Every manifest in the plugin docs loads, so a reader who copies one
// gets a working plugin (the JavaScript is checked by
// packages/app/tests/plugin-e2e-recipes.test.ts).
func TestDocsManifests(t *testing.T) {
	block := regexp.MustCompile("(?s)```json\n(.*?)```")
	n := 0
	for _, doc := range []string{"plugins.md", "plugin-api.md"} {
		b, err := os.ReadFile(filepath.Join("..", "..", "docs", doc))
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range block.FindAllSubmatch(b, -1) {
			if !strings.Contains(string(m[1]), `"apiVersion"`) {
				continue
			}
			n++
			if _, err := Parse(m[1], "docs"); err != nil {
				t.Errorf("%s: a manifest does not load: %v\n%s", doc, err, m[1])
			}
		}
	}
	if n < 2 {
		t.Fatalf("found %d manifests in the docs", n)
	}
}
