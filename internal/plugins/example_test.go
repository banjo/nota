package plugins

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/banjo/nota/internal/vault"
)

// The example plugins in examples/plugins load without an error, the way
// the app would read them from a vault.
func TestExamplePlugins(t *testing.T) {
	root := filepath.Join("..", "..", "examples", "plugins")
	dirs, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	files := map[string]string{}
	for _, d := range dirs {
		err := filepath.WalkDir(filepath.Join(root, d.Name()), func(p string, e os.DirEntry, err error) error {
			if err != nil || e.IsDir() {
				return err
			}
			b, err := os.ReadFile(p)
			if err != nil {
				return err
			}
			rel, _ := filepath.Rel(root, p)
			files[".nota/plugins/"+filepath.ToSlash(rel)] = string(b)
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	v, err := vault.OpenFS(vault.NewMemFS(files), "test", vault.Options{})
	if err != nil {
		t.Fatal(err)
	}
	ps, err := Load(v)
	if err != nil {
		t.Fatal(err)
	}
	if len(ps) != len(dirs) {
		t.Fatalf("loaded %d plugins from %d folders", len(ps), len(dirs))
	}
	for _, p := range ps {
		if p.Error != "" || p.Hash == "" || len(p.Contributes.Commands) == 0 {
			t.Errorf("%s: %+v", p.ID, p)
		}
	}
}
