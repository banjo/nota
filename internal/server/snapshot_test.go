package server

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/banjo/nota/internal/protocol"
)

// snapshot downloads and unpacks a vault's snapshot.
func (e *env) snapshot(tok string) (protocol.Snapshot, map[string][]byte) {
	e.t.Helper()
	res, body := e.do(tok, "GET", protocol.SnapshotPath("main"), nil, "")
	if res.StatusCode != 200 {
		e.t.Fatalf("snapshot: %d %s", res.StatusCode, body)
	}
	if ct := res.Header.Get("Content-Type"); ct != "application/gzip" {
		e.t.Fatalf("content type %q", ct)
	}
	gz, err := gzip.NewReader(bytes.NewReader(body))
	if err != nil {
		e.t.Fatal(err)
	}
	tr := tar.NewReader(gz)
	var snap protocol.Snapshot
	files := map[string][]byte{}
	for i := 0; ; i++ {
		h, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			e.t.Fatalf("member %d: %v", i, err)
		}
		data, err := io.ReadAll(tr)
		if err != nil {
			e.t.Fatal(err)
		}
		if i == 0 {
			if h.Name != protocol.SnapshotManifest {
				e.t.Fatalf("first member %q", h.Name)
			}
			if err := json.Unmarshal(data, &snap); err != nil {
				e.t.Fatal(err)
			}
			continue
		}
		p, ok := strings.CutPrefix(h.Name, protocol.SnapshotFilePrefix)
		if !ok {
			e.t.Fatalf("member %q", h.Name)
		}
		if _, dup := files[p]; dup {
			e.t.Fatalf("member %q twice", h.Name)
		}
		files[p] = data
	}
	return snap, files
}

// checkSnapshot compares a snapshot with the change feed and the content
// the file endpoint serves.
func (e *env) checkSnapshot(tok string, wantFiles []string) map[string][]byte {
	e.t.Helper()
	snap, files := e.snapshot(tok)
	ch := e.changes(tok, 0, protocol.MaxChangesLimit)
	if snap.Cursor != ch.Cursor {
		e.t.Fatalf("cursor %d, change feed %d", snap.Cursor, ch.Cursor)
	}
	gotJSON, _ := json.Marshal(snap.Entries)
	wantJSON, _ := json.Marshal(ch.Entries)
	if !bytes.Equal(gotJSON, wantJSON) {
		e.t.Fatalf("manifest\n%s\nchange feed\n%s", gotJSON, wantJSON)
	}
	if len(files) != len(wantFiles) {
		e.t.Fatalf("members %v, want %v", keys(files), wantFiles)
	}
	byPath := map[string]protocol.Entry{}
	for _, en := range snap.Entries {
		byPath[en.Path] = en
	}
	for _, p := range wantFiles {
		data, ok := files[p]
		if !ok {
			e.t.Fatalf("no member %s (have %v)", p, keys(files))
		}
		en := byPath[p]
		if en.Deleted || protocol.Hash(data) != en.Hash || int64(len(data)) != en.Size {
			e.t.Fatalf("%s: %d bytes hash %s, entry %+v", p, len(data), protocol.Hash(data), en)
		}
		res, body := e.do(tok, "GET", protocol.FilePath("main", p), nil, "")
		if res.StatusCode != 200 || !bytes.Equal(body, data) {
			e.t.Fatalf("%s: GET %d, %d bytes vs %d in the snapshot", p, res.StatusCode, len(body), len(data))
		}
	}
	return files
}

func keys(m map[string][]byte) []string {
	var out []string
	for k := range m {
		out = append(out, k)
	}
	return out
}

func TestSnapshot(t *testing.T) {
	e := newEnv(t, Config{})
	tok := e.user("anton@example.com")
	big := strings.Repeat("0123456789abcdef", (snapshotSmall+1000)/16) // streamed path
	for _, f := range []struct{ p, c string }{
		{"a.md", "# A\n"},
		{"Möten/Plan #1.md", "plan\n"},
		{"img/pic.png", "\x89PNG\x00\x01binary"},
		{"big.bin", big},
		{"gone.md", "bye\n"},
		{".trash/old.md", "trashed\n"},
		{".nota/state.db", "not shared\n"},
		{".nota/hooks.toml", "# hooks\n"},
		{"empty.txt", ""},
	} {
		if st, _, perr := e.put(tok, f.p, 0, f.c); st != 200 {
			t.Fatalf("put %s: %d %+v", f.p, st, perr)
		}
	}
	if st, _, _ := e.put(tok, "a.md", 1, "# A\n\nedited\n"); st != 200 {
		t.Fatal("edit")
	}
	if res, body := e.do(tok, "DELETE", protocol.FilePath("main", "gone.md"), map[string]string{protocol.HeaderBaseVersion: "5"}, ""); res.StatusCode != 200 {
		t.Fatalf("delete: %d %s", res.StatusCode, body)
	}
	want := []string{"a.md", "Möten/Plan #1.md", "img/pic.png", "big.bin", ".nota/hooks.toml", "empty.txt"}
	files := e.checkSnapshot(tok, want)
	if string(files["a.md"]) != "# A\n\nedited\n" {
		t.Fatalf("a.md = %q", files["a.md"])
	}

	// A working copy that does not match the log: those files come from
	// the blob store.
	dirs, _ := filepath.Glob(filepath.Join(e.srv.cfg.DataDir, "vaults", "*"))
	if len(dirs) != 1 {
		t.Fatalf("working copies %v", dirs)
	}
	ws := dirs[0]
	if err := os.WriteFile(filepath.Join(ws, "a.md"), []byte("# stale\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "big.bin"), []byte(strings.Replace(big, "0", "X", 1)), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(ws, "img", "pic.png")); err != nil {
		t.Fatal(err)
	}
	files = e.checkSnapshot(tok, want)
	if string(files["a.md"]) != "# A\n\nedited\n" || string(files["big.bin"]) != big {
		t.Fatal("stale working copy served")
	}
	if !strings.Contains(e.log.String(), `"from_blobs":3`) {
		t.Fatalf("log does not count 3 blob fetches:\n%s", e.log.String())
	}
}

func TestSnapshotEmptyVault(t *testing.T) {
	e := newEnv(t, Config{})
	tok := e.user("anton@example.com")
	snap, files := e.snapshot(tok)
	if snap.Cursor != 0 || len(snap.Entries) != 0 || len(files) != 0 {
		t.Fatalf("%+v %v", snap, keys(files))
	}
}

func TestSnapshotAuth(t *testing.T) {
	e := newEnv(t, Config{})
	tok := e.user("anton@example.com")
	other := e.user("other@example.com")
	if st, _, _ := e.put(tok, "a.md", 0, "secret\n"); st != 200 {
		t.Fatal("put")
	}
	res, _ := e.do("", "GET", protocol.SnapshotPath("main"), nil, "")
	if res.StatusCode != 401 {
		t.Fatalf("no token: %d", res.StatusCode)
	}
	res, _ = e.do("bogus", "GET", protocol.SnapshotPath("main"), nil, "")
	if res.StatusCode != 401 {
		t.Fatalf("bad token: %d", res.StatusCode)
	}
	res, _ = e.do(tok, "GET", protocol.SnapshotPath("main"), map[string]string{protocol.HeaderProtocol: ""}, "")
	if res.StatusCode != 426 {
		t.Fatalf("no protocol: %d", res.StatusCode)
	}
	res, _ = e.do(tok, "GET", protocol.SnapshotPath("nope"), nil, "")
	if res.StatusCode != 404 {
		t.Fatalf("unknown vault: %d", res.StatusCode)
	}
	// The other user's "main" is their own, empty vault.
	snap, files := e.snapshot(other)
	if len(snap.Entries) != 0 || len(files) != 0 {
		t.Fatalf("other user sees %+v", snap)
	}
}
