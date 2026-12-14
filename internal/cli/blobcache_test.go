package cli

import (
	"testing"

	"github.com/banjo/nota/internal/server"
)

func TestBlobCacheSize(t *testing.T) {
	for spec, want := range map[string]int64{
		"":       server.DefaultBlobCache,
		"0":      0,
		"off":    0,
		"OFF":    0,
		"2GB":    2e9,
		"512MiB": 512 << 20,
	} {
		t.Setenv(EnvServerBlobCache, spec)
		if got, err := blobCacheSize(); err != nil || got != want {
			t.Errorf("%q: %d %v, want %d", spec, got, err, want)
		}
	}
	t.Setenv(EnvServerBlobCache, "lots")
	if _, err := blobCacheSize(); err == nil {
		t.Error("bad size accepted")
	}
}
