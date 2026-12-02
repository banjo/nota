package plugins

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

// The embedded d.ts is the one the landing serves; packages/plugin-api's
// tests/dts.test.ts checks both against the API's source.
func TestTypesDTS(t *testing.T) {
	if !bytes.Contains(TypesDTS, []byte("declare const nota: NotaPlugin.Nota;")) {
		t.Fatal("TypesDTS does not declare the global nota")
	}
	landing, err := os.ReadFile(filepath.Join("..", "..", "apps", "landing", "public", "plugins", "nota-plugin.d.ts"))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(landing, TypesDTS) {
		t.Fatal("apps/landing/public/plugins/nota-plugin.d.ts differs from the embedded copy: run NOTA_UPDATE_DTS=1 bunx vp test in packages/plugin-api")
	}
}
