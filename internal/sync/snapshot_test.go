package sync

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"maps"
	"math/rand/v2"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/banjo/nota/internal/protocol"
)

// snapTransport counts snapshot requests and file downloads, and can
// refuse, cut off or rewrite the snapshot.
type snapTransport struct {
	rt http.RoundTripper
	// status, when set, answers the snapshot with that status.
	status int
	// cut keeps only that share of the snapshot body, then fails the read
	// like a dropped connection.
	cut float64
	// rewrite replaces the unpacked members (name → content, in order).
	rewrite func(names []string, files map[string][]byte) ([]string, map[string][]byte)
	// failFiles makes every file download fail.
	failFiles atomic.Bool

	snapshots, files atomic.Int32
	// read counts the snapshot bytes the client consumed.
	read atomic.Int64
}

type countingBody struct {
	io.ReadCloser
	n *atomic.Int64
}

func (c countingBody) Read(b []byte) (int, error) {
	n, err := c.ReadCloser.Read(b)
	c.n.Add(int64(n))
	return n, err
}

func (s *snapTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if _, ok := filePathOf(r); ok {
		s.files.Add(1)
		if s.failFiles.Load() {
			return nil, errors.New("network is down")
		}
		return s.rt.RoundTrip(r)
	}
	if !strings.HasSuffix(r.URL.Path, "/snapshot") {
		return s.rt.RoundTrip(r)
	}
	s.snapshots.Add(1)
	if s.status != 0 {
		return errResponse(s.status, "http_"+fmt.Sprint(s.status)), nil
	}
	res, err := s.rt.RoundTrip(r)
	if err != nil || res.StatusCode != 200 {
		return res, err
	}
	if s.cut == 0 && s.rewrite == nil {
		res.Body = countingBody{res.Body, &s.read}
		return res, nil
	}
	body, err := io.ReadAll(res.Body)
	res.Body.Close()
	if err != nil {
		return nil, err
	}
	if s.rewrite != nil {
		body = rewriteArchive(body, s.rewrite)
	}
	if s.cut > 0 {
		res.Body = io.NopCloser(io.MultiReader(bytes.NewReader(body[:int(float64(len(body))*s.cut)]), errReader{}))
	} else {
		res.Body = io.NopCloser(bytes.NewReader(body))
	}
	return res, nil
}

type errReader struct{}

func (errReader) Read([]byte) (int, error) { return 0, errors.New("connection reset by peer") }

func rewriteArchive(body []byte, fn func([]string, map[string][]byte) ([]string, map[string][]byte)) []byte {
	gz, err := gzip.NewReader(bytes.NewReader(body))
	if err != nil {
		panic(err)
	}
	tr := tar.NewReader(gz)
	var names []string
	files := map[string][]byte{}
	for {
		h, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			panic(err)
		}
		data, _ := io.ReadAll(tr)
		names = append(names, h.Name)
		files[h.Name] = data
	}
	names, files = fn(names, files)
	var out bytes.Buffer
	gw := gzip.NewWriter(&out)
	tw := tar.NewWriter(gw)
	for _, n := range names {
		_ = tw.WriteHeader(&tar.Header{Typeflag: tar.TypeReg, Name: n, Size: int64(len(files[n])), Mode: 0o644})
		_, _ = tw.Write(files[n])
	}
	tw.Close()
	gw.Close()
	return out.Bytes()
}

func (n *node) snap() *snapTransport {
	s := &snapTransport{rt: n.rt.rt}
	n.rt.rt = s
	return s
}

// sameState compares two nodes' sync state: every row and the cursor.
func sameState(t *testing.T, a, b *node) {
	t.Helper()
	ra, err := a.e.st.all()
	if err != nil {
		t.Fatal(err)
	}
	rb, err := b.e.st.all()
	if err != nil {
		t.Fatal(err)
	}
	if !maps.Equal(ra, rb) {
		t.Errorf("state rows differ:\n%s: %+v\n%s: %+v", a.name, ra, b.name, rb)
	}
	if ca, cb := a.e.st.cursor(), b.e.st.cursor(); ca != cb {
		t.Errorf("cursor %s %d, %s %d", a.name, ca, b.name, cb)
	}
}

// A fresh device downloads the vault in one request and ends up exactly
// where a file-by-file pull ends up.
func TestSnapshotFirstSync(t *testing.T) {
	h := newHarness(t)
	a := h.node("a")
	for i := range 30 {
		a.write(numbered("dir/sub/f", i), fmt.Sprintf("# %d\n\ncontent %d\n", i, i))
	}
	a.write("Möten/Plan #1.md", "plan\n")
	a.write("img/pic.png", "\x89PNG\x00\x01binary")
	a.write("empty.txt", "")
	a.write("gone.md", "bye\n")
	a.write("old/place.md", "moving\n")
	a.write(".nota/private.txt", "never synced")
	a.write(".nota/hooks.toml", "# hooks\n")
	a.sync()
	a.rm("gone.md")
	if err := os.MkdirAll(filepath.Join(a.dir, "new"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(filepath.Join(a.dir, "old/place.md"), filepath.Join(a.dir, "new/place.md")); err != nil {
		t.Fatal(err)
	}
	a.write("dir/sub/f001.md", "# edited\n")
	a.sync()

	b, c := h.node("b"), h.node("c")
	sb, sc := b.snap(), c.snap()
	sc.status = http.StatusNotFound
	rb, rc := b.sync(), c.sync()
	if sb.snapshots.Load() != 1 || sb.files.Load() != 0 {
		t.Fatalf("b: %d snapshots, %d file downloads", sb.snapshots.Load(), sb.files.Load())
	}
	if sc.files.Load() != int32(len(rc.Pulled)) || len(rc.Pulled) != 35 {
		t.Fatalf("c: %d file downloads, pulled %d", sc.files.Load(), len(rc.Pulled))
	}
	if !slices.Equal(rb.Pulled, rc.Pulled) || len(rb.Errors)+len(rc.Errors) != 0 || rb.Cursor != rc.Cursor {
		t.Fatalf("snapshot %+v\nfile by file %+v", rb, rc)
	}
	sameFiles(t, a, b)
	sameFiles(t, a, c)
	sameState(t, b, c)
	if _, err := b.v.ReadFile(".nota/private.txt"); err == nil {
		t.Fatal("private file arrived")
	}

	// Afterwards b is an ordinary device: idle, then incremental.
	if res := b.sync(); res.Changed() || sb.snapshots.Load() != 1 {
		t.Fatalf("not idle: %+v", res)
	}
	a.write("later.md", "later\n")
	a.sync()
	if res := b.sync(); !slices.Equal(res.Pulled, []string{"later.md"}) || sb.snapshots.Load() != 1 || sb.files.Load() != 1 {
		t.Fatalf("incremental: %+v, %d snapshots", res, sb.snapshots.Load())
	}
}

// Files already on a fresh device go through push/merge/conflict exactly
// as without the snapshot: nothing is overwritten.
func TestSnapshotExistingFiles(t *testing.T) {
	type outcome struct {
		a, b      map[string]string
		conflicts []Conflict
		merged    []string
	}
	run := func(snapshot bool) outcome {
		h := newHarness(t)
		a := h.node("a")
		a.write("same.md", "same\n")
		a.write("differ.md", "one\ntwo\nthree\nremote\n")
		a.write("clash.md", "remote\n")
		a.write("pic.bin", "remote-bin")
		a.write("only-remote.md", "r\n")
		a.sync()
		b := h.node("b")
		if !snapshot {
			b.snap().status = http.StatusNotFound
		}
		b.write("same.md", "same\n")
		b.write("differ.md", "local\none\ntwo\nthree\n")
		b.write("clash.md", "local\n")
		b.write("pic.bin", "local-bin")
		b.write("only-local.md", "l\n")
		res := b.sync()
		b.sync()
		a.sync()
		sameFiles(t, a, b)
		return outcome{a: a.files(), b: b.files(), conflicts: res.Conflicts, merged: res.Merged}
	}
	with, without := run(true), run(false)
	if !maps.Equal(with.b, without.b) || !maps.Equal(with.a, without.a) ||
		!slices.Equal(with.conflicts, without.conflicts) || !slices.Equal(with.merged, without.merged) {
		t.Fatalf("snapshot %+v\nfile by file %+v", with, without)
	}
	var all []string
	for _, c := range with.b {
		all = append(all, c)
	}
	for _, want := range []string{"local-bin", "remote-bin", "local\n", "remote\n", "l\n", "r\n",
		"local\none\ntwo\nthree\n", "one\ntwo\nthree\nremote\n"} {
		if !slices.Contains(all, want) {
			t.Errorf("lost %q: %v", want, with.b)
		}
	}
}

// A server without the endpoint (or refusing it) gets the file-by-file
// pull.
func TestSnapshotUnsupported(t *testing.T) {
	h := newHarness(t)
	a := h.node("a")
	for i := range 5 {
		a.write(numbered("f", i), "x\n")
	}
	a.sync()
	for _, status := range []int{404, 405, 501, 500} {
		b := h.node(fmt.Sprint("b", status))
		s := b.snap()
		s.status = status
		res := b.sync()
		if len(res.Pulled) != 5 || s.files.Load() != 5 || s.snapshots.Load() != 1 {
			t.Fatalf("%d: %+v, %d downloads", status, res, s.files.Load())
		}
		sameFiles(t, a, b)
	}
}

// An archive that breaks off keeps what arrived and never moves the
// cursor past what is missing; the rest comes file by file.
func TestSnapshotCutOff(t *testing.T) {
	h := newHarness(t)
	a := h.node("a")
	rng := rand.New(rand.NewPCG(1, 2))
	const n = 60
	for i := range n {
		buf := make([]byte, 4096) // incompressible, so the cut lands mid-way
		for j := range buf {
			buf[j] = byte('a' + rng.IntN(26))
		}
		a.write(numbered("f", i), string(buf))
	}
	a.sync()

	// The download breaks and the network is gone: the pass fails, but
	// what arrived stays, and the cursor stays at 0.
	b := h.node("b")
	s := b.snap()
	s.cut = 0.5
	s.failFiles.Store(true)
	if _, err := b.e.Sync(t.Context()); err == nil {
		t.Fatal("pass succeeded without the network")
	}
	got := len(b.files())
	if got == 0 || got >= n {
		t.Fatalf("%d of %d files after the cut", got, n)
	}
	// The pull that follows the broken snapshot in the same pass moves the
	// cursor over what the snapshot applied, up to the first file missing.
	cur := b.e.st.cursor()
	if cur >= n {
		t.Fatalf("cursor %d after a broken snapshot", cur)
	}
	for i := range int(cur) { // file i has version i+1
		if _, err := b.v.ReadFile(numbered("f", i)); err != nil {
			t.Fatalf("cursor %d is past the missing %s", cur, numbered("f", i))
		}
	}
	// Next pass: the normal pull fetches only what is missing.
	s.cut = 0
	s.failFiles.Store(false)
	before := s.files.Load()
	res := b.sync()
	if len(res.Pulled) != n-got || int(s.files.Load()-before) != n-got || s.snapshots.Load() != 1 {
		t.Fatalf("pulled %d, %d downloads, %d snapshots; want %d", len(res.Pulled), s.files.Load()-before, s.snapshots.Load(), n-got)
	}
	sameFiles(t, a, b)
	if res := b.sync(); res.Changed() || res.Cursor != n {
		t.Fatalf("not idle: %+v", res)
	}

	// With the network up the same pass finishes the job.
	c := h.node("c")
	sc := c.snap()
	sc.cut = 0.5
	res = c.sync()
	if len(res.Pulled) != n || sc.files.Load() == 0 || sc.files.Load() >= n || res.Cursor != n {
		t.Fatalf("c: pulled %d with %d downloads, cursor %d", len(res.Pulled), sc.files.Load(), res.Cursor)
	}
	sameFiles(t, a, c)
}

// Members that are missing, damaged or unknown cost a download each,
// nothing more.
func TestSnapshotBadMembers(t *testing.T) {
	h := newHarness(t)
	a := h.node("a")
	for i := range 10 {
		a.write(numbered("f", i), fmt.Sprintf("content %d\n", i))
	}
	a.sync()
	b := h.node("b")
	s := b.snap()
	s.rewrite = func(names []string, files map[string][]byte) ([]string, map[string][]byte) {
		pre := protocol.SnapshotFilePrefix
		names = slices.DeleteFunc(names, func(n string) bool { return n == pre+"f001.md" })
		files[pre+"f002.md"] = []byte("content X\n") // same size, other bytes
		files[pre+"f003.md"] = []byte("short")
		names = append(names, pre+"unknown.md", "stray")
		files[pre+"unknown.md"] = []byte("?")
		files["stray"] = []byte("?")
		return names, files
	}
	res := b.sync()
	if len(res.Pulled) != 10 || s.files.Load() != 3 || len(res.Errors) != 0 {
		t.Fatalf("%+v, %d downloads", res, s.files.Load())
	}
	sameFiles(t, a, b)
	if _, err := b.v.ReadFile("unknown.md"); err == nil {
		t.Fatal("a member outside the manifest was written")
	}
}

// The device that uploads a vault in its first pass does not download it
// back: it reads the manifest and drops the archive.
func TestSnapshotUploader(t *testing.T) {
	h := newHarness(t)
	a := h.node("a")
	rng := rand.New(rand.NewPCG(3, 4))
	const n = 40
	for i := range n {
		buf := make([]byte, 16<<10)
		for j := range buf {
			buf[j] = byte('a' + rng.IntN(26))
		}
		a.write(numbered("f", i), string(buf))
	}
	s := a.snap()
	res := a.sync()
	if len(res.Pushed) != n || len(res.Pulled) != 0 || s.files.Load() != 0 || res.Cursor != n {
		t.Fatalf("%+v, %d downloads", res, s.files.Load())
	}
	if s.snapshots.Load() != 1 || s.read.Load() > 128<<10 {
		t.Fatalf("%d snapshots, read %d of ~%d bytes", s.snapshots.Load(), s.read.Load(), n*16<<10)
	}
	b := h.node("b")
	sb := b.snap()
	b.sync()
	if sb.read.Load() < n*8<<10 || sb.files.Load() != 0 {
		t.Fatalf("b read %d bytes, %d downloads", sb.read.Load(), sb.files.Load())
	}
	sameFiles(t, a, b)
}
