package plugins

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/banjo/nota/internal/vault"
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

func TestNewLoadsAndRefusesTakenIDs(t *testing.T) {
	v, err := vault.OpenFS(vault.NewMemFS(nil), "mem", vault.Options{})
	if err != nil {
		t.Fatal(err)
	}
	p, err := New(v, NewOptions{ID: "hello"})
	if err != nil {
		t.Fatal(err)
	}
	if p.Name != "Hello" || p.Main != "main.js" || p.Hash == "" || len(p.Contributes.Commands) != 1 {
		t.Fatalf("New = %+v", p)
	}
	if _, err := New(v, NewOptions{ID: "hello"}); !errors.Is(err, ErrExists) {
		t.Fatalf("again: %v, want ErrExists", err)
	}
	for _, id := range []string{"Hello", "a_b", "", "-x", "a/b"} {
		if _, err := New(v, NewOptions{ID: id}); !errors.Is(err, ErrInvalid) {
			t.Errorf("New(%q) = %v, want ErrInvalid", id, err)
		}
	}
	if _, err := New(v, NewOptions{ID: "net", Permissions: []string{"internet"}}); !errors.Is(err, ErrInvalid) {
		t.Errorf("unknown permission: %v", err)
	}
	if TitleFromID("daily-note") != "Daily note" {
		t.Error(TitleFromID("daily-note"))
	}
}
