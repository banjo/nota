package sync

import (
	"fmt"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"
)

// latencyTransport delays every file download (and the snapshot
// request, once), like a server that reads its blobs from a bucket far
// away.
type latencyTransport struct {
	rt    http.RoundTripper
	delay time.Duration
}

func (l latencyTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.Method == "GET" && (strings.Contains(r.URL.Path, "/files/") || strings.HasSuffix(r.URL.Path, "/snapshot")) {
		time.Sleep(l.delay)
	}
	return l.rt.RoundTrip(r)
}

// TestFirstPullLatency times a first sync of 300 files into an empty
// vault when every file download takes 50 ms: once through the snapshot
// (one request) and once file by file against a server without it. It
// only runs with NOTA_SYNC_BENCH=1:
//
//	NOTA_SYNC_BENCH=1 go test ./internal/sync -run TestFirstPullLatency -v
func TestFirstPullLatency(t *testing.T) {
	if os.Getenv("NOTA_SYNC_BENCH") == "" {
		t.Skip("set NOTA_SYNC_BENCH=1")
	}
	const files, delay = 300, 50 * time.Millisecond
	h := newHarness(t)
	a := h.node("a")
	for i := range files {
		a.write(fmt.Sprintf("dir%d/note%03d.md", i%10, i), fmt.Sprintf("# Note %d\n\n%s\n", i, strings.Repeat("text ", 200)))
	}
	a.sync()
	for _, mode := range []string{"snapshot", "file by file"} {
		b := h.node(strings.ReplaceAll(mode, " ", "-"))
		if mode != "snapshot" {
			b.snap().status = http.StatusNotFound
		}
		b.rt.rt = latencyTransport{rt: b.rt.rt, delay: delay}
		start := time.Now()
		res := b.sync()
		took := time.Since(start)
		if len(res.Pulled) != files {
			t.Fatalf("%s: pulled %d", mode, len(res.Pulled))
		}
		sameFiles(t, a, b)
		t.Logf("first pull, %s: %d files, %v per request: %v (%.1f ms/file)", mode, files, delay, took.Round(time.Millisecond),
			float64(took.Microseconds())/1000/files)
	}
}
