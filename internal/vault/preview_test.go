package vault

import (
	"encoding/json"
	"os"
	"testing"
)

// preview-types.json is shared with the editor (previewKind.ts), so both
// sides agree on which embeds preview.
type previewFixture struct {
	Kinds map[string][]string `json:"kinds"`
	Media map[string]string   `json:"media"`
}

func readPreviewFixture(t *testing.T) previewFixture {
	t.Helper()
	b, err := os.ReadFile("testdata/preview-types.json")
	if err != nil {
		t.Fatal(err)
	}
	var f previewFixture
	if err := json.Unmarshal(b, &f); err != nil {
		t.Fatal(err)
	}
	return f
}

func TestPreviewType(t *testing.T) {
	f := readPreviewFixture(t)
	n := 0
	for kind, names := range f.Kinds {
		for _, name := range names {
			n++
			if got := PreviewType(name); got != kind {
				t.Errorf("PreviewType(%q) = %q, want %q", name, got, kind)
			}
		}
	}
	if n < 30 {
		t.Fatalf("only %d cases read", n)
	}
}

func TestPreviewMediaType(t *testing.T) {
	for name, want := range readPreviewFixture(t).Media {
		if got := MediaType(name); got != want {
			t.Errorf("MediaType(%q) = %q, want %q", name, got, want)
		}
	}
}
