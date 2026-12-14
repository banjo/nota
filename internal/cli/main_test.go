package cli

import (
	"os"
	"path/filepath"
	"testing"
)

// TestMain keeps the usage log of in-process Main calls out of $HOME.
func TestMain(m *testing.M) {
	dir, err := os.MkdirTemp("", "nota-cli-usage")
	if err != nil {
		panic(err)
	}
	os.Setenv("NOTA_USAGE_FILE", filepath.Join(dir, "usage.jsonl"))
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}
