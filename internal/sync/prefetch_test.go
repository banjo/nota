package sync

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	gosync "sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/banjo/nota/internal/protocol"
)

// hookTransport lets a test act on file downloads and on the change
// feed, and counts how many downloads run at once. It answers 404 to
// the snapshot unless snapshot is set, so a first pull goes file by
// file, as against a server without the endpoint.
type hookTransport struct {
	rt       http.RoundTripper
	snapshot bool
	// get runs before a file GET is sent; a non-nil response replaces
	// the server's.
	get func(p string) *http.Response
	// afterChanges runs once the body of a change-feed page is read.
	afterChanges func()
	delay        time.Duration

	running, peak atomic.Int32
}

func filePathOf(r *http.Request) (string, bool) {
	_, rest, ok := strings.Cut(r.URL.EscapedPath(), "/files/")
	if !ok || r.Method != "GET" {
		return "", false
	}
	p, err := url.PathUnescape(rest)
	return p, err == nil
}

func (h *hookTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if !h.snapshot && strings.HasSuffix(r.URL.Path, "/snapshot") {
		return errResponse(http.StatusNotFound, protocol.CodeNotFound), nil
	}
	if p, ok := filePathOf(r); ok {
		n := h.running.Add(1)
		defer h.running.Add(-1)
		for {
			old := h.peak.Load()
			if n <= old || h.peak.CompareAndSwap(old, n) {
				break
			}
		}
		if h.delay > 0 {
			time.Sleep(h.delay)
		}
		if h.get != nil {
			if res := h.get(p); res != nil {
				return res, nil
			}
		}
		return h.rt.RoundTrip(r)
	}
	res, err := h.rt.RoundTrip(r)
	if err == nil && h.afterChanges != nil && strings.HasSuffix(r.URL.Path, "/changes") {
		body, rerr := io.ReadAll(res.Body)
		res.Body.Close()
		if rerr != nil {
			return nil, rerr
		}
		res.Body = io.NopCloser(bytes.NewReader(body))
		h.afterChanges()
	}
	return res, err
}

func errResponse(status int, code string) *http.Response {
	body := fmt.Sprintf(`{"code":%q,"message":"injected"}`, code)
	return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": {"application/json"}},
		Body: io.NopCloser(strings.NewReader(body))}
}

func (n *node) hook() *hookTransport {
	h := &hookTransport{rt: n.rt.rt}
	n.rt.rt = h
	return h
}

func numbered(prefix string, i int) string { return fmt.Sprintf("%s%03d.md", prefix, i) }

// Many files arrive through concurrent downloads, over several pages,
// with the state rows and the cursor exactly as a sequential pull leaves
// them.
func TestPullConcurrent(t *testing.T) {
	h := newHarness(t)
	a, b := h.node("a"), h.node("b")
	const n = 120
	for i := range n {
		p := numbered("dir/sub/f", i)
		if i%3 == 0 {
			p = numbered("f", i)
		}
		a.write(p, fmt.Sprintf("# %d\n\ncontent %d\n", i, i))
	}
	a.sync()
	b.e.opts.PageSize = 50
	tr := b.hook()
	tr.delay = 5 * time.Millisecond
	res := b.sync()
	if len(res.Pulled) != n || len(res.Errors) != 0 || res.Cursor != n {
		t.Fatalf("pulled %d errors %v cursor %d", len(res.Pulled), res.Errors, res.Cursor)
	}
	if !slices.IsSorted(res.Pulled) {
		t.Fatalf("not applied in version order: %v", res.Pulled)
	}
	if tr.peak.Load() < 2 {
		t.Fatalf("downloads did not overlap (peak %d)", tr.peak.Load())
	}
	sameFiles(t, a, b)
	ra, _ := a.e.st.all()
	rb, _ := b.e.st.all()
	if len(rb) != n {
		t.Fatalf("b has %d state rows", len(rb))
	}
	for p, r := range ra {
		if got := rb[p]; got.Version != r.Version || got.BaseHash != r.BaseHash || got.Deleted {
			t.Errorf("%s: row %+v, want %+v", p, got, r)
		}
	}
	if res := b.sync(); res.Changed() || res.Cursor != n {
		t.Fatalf("not idle: %+v", res)
	}
}

// A file edited locally while its download is in flight keeps the edit;
// the next pass merges it like any other local change.
func TestPullLocalEditDuringPrefetch(t *testing.T) {
	h := newHarness(t)
	a, b := h.node("a"), h.node("b")
	a.write("x.md", "line one\n")
	a.sync()
	b.sync()
	a.write("x.md", "line one\nfrom a\n")
	for i := range 20 {
		a.write(numbered("y", i), "y\n")
	}
	a.sync()

	tr := b.hook()
	var once gosync.Once
	tr.get = func(p string) *http.Response {
		if p == "x.md" {
			once.Do(func() { b.write("x.md", "local edit\nline one\n") })
		}
		return nil
	}
	res := b.sync()
	if slices.Contains(res.Pulled, "x.md") || len(res.Pulled) != 20 {
		t.Fatalf("pulled %v", res.Pulled)
	}
	if got := b.read("x.md"); got != "local edit\nline one\n" {
		t.Fatalf("local edit overwritten: %q", got)
	}
	tr.get = nil
	b.sync()
	a.sync()
	sameFiles(t, a, b)
	if got := a.read("x.md"); !strings.Contains(got, "local edit") || !strings.Contains(got, "from a") {
		t.Fatalf("merge lost a side: %q", got)
	}
}

// An error in the middle of a page stops the pass with the cursor right
// before the failed entry; files after it are not written although their
// downloads may have finished, and the next pass picks up from there.
func TestPullErrorMidPage(t *testing.T) {
	h := newHarness(t)
	a, b := h.node("a"), h.node("b")
	for i := range 30 {
		a.write(numbered("f", i), fmt.Sprintf("%d\n", i))
	}
	a.sync() // f000 is version 1, f015 version 16
	tr := b.hook()
	tr.get = func(p string) *http.Response {
		if p == "f015.md" {
			return errResponse(http.StatusInternalServerError, protocol.CodeInternal)
		}
		return nil
	}
	res, err := b.e.Sync(context.Background())
	if err == nil || !IsCode(err, protocol.CodeInternal) {
		t.Fatalf("want the injected error, got %v", err)
	}
	if b.e.st.cursor() != 15 || len(res.Pulled) != 15 {
		t.Fatalf("cursor %d pulled %v", b.e.st.cursor(), res.Pulled)
	}
	for i := range 30 {
		if got := b.v.FileExists(numbered("f", i)); got != (i < 15) {
			t.Errorf("f%03d exists = %v", i, got)
		}
	}
	if rows, _ := b.e.st.all(); len(rows) != 15 {
		t.Fatalf("%d state rows", len(rows))
	}
	tr.get = nil
	res = b.sync()
	if len(res.Pulled) != 15 || res.Pulled[0] != "f015.md" || res.Cursor != 30 {
		t.Fatalf("second pass: %+v", res)
	}
	sameFiles(t, a, b)
}

// Files deleted on the server after the change feed was read (410) or
// gone (404) are skipped without an error; the tombstone arrives later.
func TestPullDeletedMeanwhile(t *testing.T) {
	h := newHarness(t)
	a, b := h.node("a"), h.node("b")
	for i := range 20 {
		a.write(numbered("g", i), fmt.Sprintf("%d\n", i))
	}
	a.sync()
	tr := b.hook()
	var once gosync.Once
	tr.afterChanges = func() {
		once.Do(func() {
			a.rm("g005.md")
			a.rm("g010.md")
			a.sync()
		})
	}
	tr.get = func(p string) *http.Response {
		if p == "g007.md" {
			return errResponse(http.StatusNotFound, protocol.CodeNotFound)
		}
		return nil
	}
	res := b.sync()
	for _, p := range []string{"g005.md", "g007.md", "g010.md"} {
		if slices.Contains(res.Pulled, p) || b.v.FileExists(p) {
			t.Errorf("%s was written", p)
		}
	}
	if len(res.Pulled) != 17 || len(res.Errors) != 0 || res.Cursor != 20 {
		t.Fatalf("pass: %+v", res)
	}
	tr.get, tr.afterChanges = nil, nil
	res = b.sync()
	if res.Changed() || len(res.Errors) != 0 || res.Cursor != 22 {
		t.Fatalf("tombstones: %+v", res)
	}
	if rows, _ := b.e.st.all(); !rows["g005.md"].Deleted || !rows["g010.md"].Deleted {
		t.Fatalf("tombstones not recorded: %+v %+v", rows["g005.md"], rows["g010.md"])
	}
}

// A cancelled pull stops the downloads still running.
func TestPullCancel(t *testing.T) {
	h := newHarness(t)
	a, b := h.node("a"), h.node("b")
	for i := range 40 {
		a.write(numbered("c", i), "c\n")
	}
	a.sync()
	ctx, cancel := context.WithCancel(context.Background())
	tr := b.hook()
	tr.get = func(p string) *http.Response {
		if p == "c010.md" {
			cancel()
		}
		return nil
	}
	if _, err := b.e.Sync(ctx); err == nil {
		t.Fatal("want the cancellation")
	}
	deadline := time.Now().Add(5 * time.Second)
	for tr.running.Load() != 0 {
		if time.Now().After(deadline) {
			t.Fatalf("%d downloads still running", tr.running.Load())
		}
		time.Sleep(10 * time.Millisecond)
	}
	tr.get = nil
	if res := b.sync(); res.Cursor != 40 {
		t.Fatalf("after cancel: %+v", res)
	}
	sameFiles(t, a, b)
}
