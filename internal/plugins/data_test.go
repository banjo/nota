package plugins

import (
	"errors"
	"strings"
	"testing"

	"github.com/banjo/nota/internal/vault"
)

func dataVault(t *testing.T) *vault.Vault {
	t.Helper()
	return open(t, map[string]string{
		Dir + "/coder/manifest.json": `{"apiVersion":1,"main":"main.js"}`,
		Dir + "/coder/main.js":       "nota.command('go', () => {})",
		Dir + "/theme/manifest.json": `{"contributes":{"themes":[{"id":"t","light":{"background":"#fff","text":"#000","ink":"#00f"}}]}}`,
	})
}

func TestPluginData(t *testing.T) {
	v := dataVault(t)
	before, err := Load(v)
	if err != nil {
		t.Fatal(err)
	}
	if d, err := ReadData(v, "coder"); err != nil || string(d) != "null" {
		t.Fatalf("no data yet = %s, %v", d, err)
	}
	if err := WriteData(v, "coder", []byte(`{"badges":false,"n":3}`)); err != nil {
		t.Fatal(err)
	}
	if d, err := ReadData(v, "coder"); err != nil || string(d) != `{"badges":false,"n":3}` {
		t.Fatalf("data = %s, %v", d, err)
	}
	raw, err := v.FS().ReadFile(Dir + "/coder/" + DataName)
	if err != nil || string(raw) != `{"badges":false,"n":3}` {
		t.Fatalf("data.json on disk = %q, %v", raw, err)
	}
	// data.json is not part of the hash: the plugin stays enabled.
	after, _ := Load(v)
	if after[0].Hash != before[0].Hash || after[0].Error != "" {
		t.Fatalf("hash changed with data.json: %+v -> %+v", before[0], after[0])
	}
}

func TestPluginDataLimits(t *testing.T) {
	v := dataVault(t)
	big := `"` + strings.Repeat("x", MaxData) + `"`
	if err := WriteData(v, "coder", []byte(big)); !errors.Is(err, ErrDataTooLarge) {
		t.Errorf("too large: %v", err)
	}
	if err := WriteData(v, "coder", []byte(`"`+strings.Repeat("x", MaxData-2)+`"`)); err != nil {
		t.Errorf("exactly the cap: %v", err)
	}
	for _, bad := range []string{"", "{", "{} {}", "nope"} {
		if err := WriteData(v, "coder", []byte(bad)); !errors.Is(err, ErrBadData) {
			t.Errorf("%q: %v", bad, err)
		}
	}
	if err := WriteData(v, "nope", []byte("1")); !errors.Is(err, ErrNotFound) {
		t.Errorf("unknown plugin: %v", err)
	}
	if _, err := ReadData(v, "theme"); !errors.Is(err, ErrBroken) {
		t.Errorf("a plugin without code has no storage: %v", err)
	}
	if err := WriteData(v, "theme", []byte("1")); !errors.Is(err, ErrBroken) {
		t.Errorf("a plugin without code has no storage: %v", err)
	}
	// A data.json someone else broke reads as an error, not as data.
	if _, _, err := v.WriteFile(Dir+"/coder/"+DataName, []byte("{oops")); err != nil {
		t.Fatal(err)
	}
	if _, err := ReadData(v, "coder"); !errors.Is(err, ErrBadData) {
		t.Errorf("broken data.json: %v", err)
	}
}
