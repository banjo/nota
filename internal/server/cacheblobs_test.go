package server

import (
	"bytes"
	"context"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/banjo/nota/internal/protocol"
)

// countingBlobs counts Opens of the store it wraps, and can slow them
// down. It hides any Seek of the inner store's readers, like a bucket.
type countingBlobs struct {
	BlobStore
	opens atomic.Int32
	delay time.Duration
}

func (c *countingBlobs) Open(ctx context.Context, hash string) (io.ReadCloser, error) {
	c.opens.Add(1)
	if c.delay > 0 {
		time.Sleep(c.delay)
	}
	rc, err := c.BlobStore.Open(ctx, hash)
	if err != nil {
		return nil, err
	}
	return struct{ io.ReadCloser }{rc}, nil
}

// cacheEnv is a CachedBlobs in front of the in-memory S3.
func cacheEnv(t *testing.T, max int64) (*CachedBlobs, *countingBlobs, *fakeS3, string) {
	t.Helper()
	s3 := newFakeS3(t)
	inner := &countingBlobs{BlobStore: s3.store(t, "")}
	dir := filepath.Join(t.TempDir(), "blob-cache")
	c, err := NewCachedBlobs(inner, dir, max, nil)
	if err != nil {
		t.Fatal(err)
	}
	return c, inner, s3, dir
}

func putInner(t *testing.T, b BlobStore, content string) string {
	t.Helper()
	h, _, err := b.Put(context.Background(), strings.NewReader(content), 0)
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func readBlob(t *testing.T, b BlobStore, hash string) (string, io.ReadCloser) {
	t.Helper()
	rc, err := b.Open(context.Background(), hash)
	if err != nil {
		t.Fatalf("open %s: %v", hash, err)
	}
	data, err := io.ReadAll(rc)
	rc.Close()
	if err != nil {
		t.Fatal(err)
	}
	return string(data), rc
}

func TestCachedBlobsHitMiss(t *testing.T) {
	c, inner, _, dir := cacheEnv(t, 1<<20)
	h := putInner(t, inner.BlobStore, "hello")
	if c.Has(h) {
		t.Fatal("cached before any read")
	}
	got, rc := readBlob(t, c, h)
	if got != "hello" || inner.opens.Load() != 1 || !c.Has(h) {
		t.Fatalf("miss: %q opens %d", got, inner.opens.Load())
	}
	if _, ok := rc.(*os.File); !ok {
		t.Fatalf("a miss is served from the cache file, got %T", rc)
	}
	if data, err := os.ReadFile(filepath.Join(dir, h[:2], h)); err != nil || string(data) != "hello" {
		t.Fatalf("cache file: %q %v", data, err)
	}
	got, rc = readBlob(t, c, h)
	if _, seeks := rc.(io.ReadSeeker); got != "hello" || inner.opens.Load() != 1 || !seeks {
		t.Fatalf("hit: %q opens %d seeks %v", got, inner.opens.Load(), seeks)
	}

	// Put writes through: the inner store has it, and reads never reach it.
	h2, n, err := c.Put(context.Background(), strings.NewReader("written"), 0)
	if err != nil || n != 7 || h2 != protocol.Hash([]byte("written")) || !c.Has(h2) {
		t.Fatalf("put: %s %d %v", h2, n, err)
	}
	if bi, err := c.Stat(context.Background(), h2); err != nil || bi.Size != 7 {
		t.Fatalf("stat from the inner store: %+v %v", bi, err)
	}
	if got, _ := readBlob(t, c, h2); got != "written" || inner.opens.Load() != 1 {
		t.Fatalf("read after put: %q opens %d", got, inner.opens.Load())
	}
	// Too large for the limit: nothing anywhere.
	if _, _, err := c.Put(context.Background(), strings.NewReader("too long"), 3); !errors.Is(err, ErrTooLarge) {
		t.Fatalf("limit: %v", err)
	}
	var walked int
	if err := c.Walk(context.Background(), func(BlobInfo) error { walked++; return nil }); err != nil || walked != 2 {
		t.Fatalf("walk: %d %v", walked, err)
	}

	// Delete removes both.
	if err := c.Delete(context.Background(), h); err != nil {
		t.Fatal(err)
	}
	if c.Has(h) {
		t.Fatal("still cached after delete")
	}
	if _, err := os.Stat(filepath.Join(dir, h[:2], h)); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("cache file after delete: %v", err)
	}
	if _, err := c.Open(context.Background(), h); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("open after delete: %v", err)
	}
	if _, err := c.Open(context.Background(), "nope"); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("bad hash: %v", err)
	}
	if ents, _ := os.ReadDir(filepath.Join(dir, "tmp")); len(ents) != 0 {
		t.Fatalf("temp files left: %v", ents)
	}
}

func TestCachedBlobsHashMismatch(t *testing.T) {
	c, inner, s3, dir := cacheEnv(t, 1<<20)
	h := putInner(t, inner.BlobStore, "the real content")
	s3.mu.Lock()
	s3.obj[h[:2]+"/"+h] = fakeObject{data: []byte("tampered"), mod: time.Now()}
	s3.mu.Unlock()
	if _, err := c.Open(context.Background(), h); err == nil || !strings.Contains(err.Error(), "does not match") {
		t.Fatalf("want a hash mismatch, got %v", err)
	}
	if c.Has(h) {
		t.Fatal("cached content under a wrong hash")
	}
	if _, err := os.Stat(filepath.Join(dir, h[:2], h)); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("cache file: %v", err)
	}
	if ents, _ := os.ReadDir(filepath.Join(dir, "tmp")); len(ents) != 0 {
		t.Fatalf("temp files left: %v", ents)
	}
	// Missing in the store: not found, as from the store itself.
	if _, err := c.Open(context.Background(), protocol.Hash([]byte("never stored"))); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("missing: %v", err)
	}
}

func TestCachedBlobsEviction(t *testing.T) {
	c, inner, _, dir := cacheEnv(t, 100)
	var hs []string
	for _, ch := range "abcde" {
		hs = append(hs, putInner(t, inner.BlobStore, strings.Repeat(string(ch), 30)))
	}
	for _, h := range hs[:3] {
		readBlob(t, c, h)
	}
	readBlob(t, c, hs[0]) // a is now the most recent; b the least
	readBlob(t, c, hs[3])
	if cached, _ := c.Size(); cached != 90 || c.Has(hs[1]) || !c.Has(hs[0]) || !c.Has(hs[2]) || !c.Has(hs[3]) {
		t.Fatalf("after d: %d bytes, has a=%v b=%v c=%v d=%v", cached, c.Has(hs[0]), c.Has(hs[1]), c.Has(hs[2]), c.Has(hs[3]))
	}
	if _, err := os.Stat(filepath.Join(dir, hs[1][:2], hs[1])); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("evicted file still on disk: %v", err)
	}
	readBlob(t, c, hs[4])
	if c.Has(hs[2]) || !c.Has(hs[0]) || !c.Has(hs[4]) {
		t.Fatal("evicted the wrong blob")
	}
	// A blob larger than the whole cache streams from the store.
	big := putInner(t, inner.BlobStore, strings.Repeat("x", 101))
	if got, rc := readBlob(t, c, big); len(got) != 101 || c.Has(big) {
		t.Fatalf("big: %d cached %v (%T)", len(got), c.Has(big), rc)
	}
	// A restart indexes what is on disk, under the (smaller) cap.
	c2, err := NewCachedBlobs(inner, dir, 60, nil)
	if err != nil {
		t.Fatal(err)
	}
	if cached, _ := c2.Size(); cached != 60 {
		t.Fatalf("after restart: %d bytes", cached)
	}
	opens := inner.opens.Load()
	n := 0
	for _, h := range hs {
		if c2.Has(h) {
			n++
			readBlob(t, c2, h)
		}
	}
	if n != 2 || inner.opens.Load() != opens {
		t.Fatalf("restart: %d cached, %d inner opens", n, inner.opens.Load()-opens)
	}
}

func TestCachedBlobsConcurrentMisses(t *testing.T) {
	c, inner, _, _ := cacheEnv(t, 1<<20)
	inner.delay = 50 * time.Millisecond
	content := strings.Repeat("concurrent\n", 1000)
	h := putInner(t, inner.BlobStore, content)
	var wg sync.WaitGroup
	errs := make(chan error, 20)
	for range 20 {
		wg.Go(func() {
			rc, err := c.Open(context.Background(), h)
			if err != nil {
				errs <- err
				return
			}
			defer rc.Close()
			data, err := io.ReadAll(rc)
			if err == nil && string(data) != content {
				err = errors.New("wrong content")
			}
			if err != nil {
				errs <- err
			}
		})
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Error(err)
	}
	if n := inner.opens.Load(); n != 1 {
		t.Fatalf("%d downloads for one blob", n)
	}
	if cached, _ := c.Size(); cached != int64(len(content)) {
		t.Fatalf("cache holds %d bytes", cached)
	}
}

// A cache that cannot write (disk full, broken dir) still serves reads
// and takes uploads, from and to the inner store.
func TestCachedBlobsWriteFailure(t *testing.T) {
	c, inner, _, dir := cacheEnv(t, 1<<20)
	h := putInner(t, inner.BlobStore, "still served")
	tmp := filepath.Join(dir, "tmp")
	if err := os.RemoveAll(tmp); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tmp, []byte("not a dir"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got, _ := readBlob(t, c, h); got != "still served" || c.Has(h) {
		t.Fatalf("fallback read: %q cached %v", got, c.Has(h))
	}
	h2, _, err := c.Put(context.Background(), strings.NewReader("uploaded"), 0)
	if err != nil || c.Has(h2) {
		t.Fatalf("fallback put: %v cached %v", err, c.Has(h2))
	}
	if got, _ := readBlob(t, inner.BlobStore, h2); got != "uploaded" {
		t.Fatalf("inner after put: %q", got)
	}
}

// Optional interfaces of the inner store stay reachable.
func TestCachedBlobsForwards(t *testing.T) {
	s3 := newFakeS3(t)
	inner := s3.store(t, "nota")
	c, err := NewCachedBlobs(inner, filepath.Join(t.TempDir(), "blob-cache"), 1<<20, nil)
	if err != nil {
		t.Fatal(err)
	}
	if c.String() != "s3://b/nota" {
		t.Fatalf("String: %q", c.String())
	}
	if err := c.Ready(context.Background()); err != nil {
		t.Fatalf("Ready: %v", err)
	}
	s3.fail(http.StatusForbidden, 1)
	if err := c.Ready(context.Background()); err == nil {
		t.Fatal("Ready should report the bucket's error")
	}
	if c.Inner() != BlobStore(inner) {
		t.Fatalf("Inner: %T", c.Inner())
	}
}

// With the cache in front of a bucket (which cannot seek), a file GET
// answers Range requests with 206.
func TestCachedBlobsRange(t *testing.T) {
	s3 := newFakeS3(t)
	c, err := NewCachedBlobs(s3.store(t, ""), filepath.Join(t.TempDir(), "blob-cache"), 1<<20, nil)
	if err != nil {
		t.Fatal(err)
	}
	e := newEnv(t, Config{Blobs: c})
	tok := e.user("anton@example.com")
	if st, _, perr := e.put(tok, "Attachments/clip.mp4", 0, "0123456789"); st != 200 {
		t.Fatalf("put: %d %v", st, perr)
	}
	// Twice: a write-through hit, then a miss after the cache forgot it.
	for i := range 2 {
		res, body := e.do(tok, "GET", protocol.FilePath("main", "Attachments/clip.mp4"), map[string]string{"Range": "bytes=2-5"}, "")
		if res.StatusCode != http.StatusPartialContent || !bytes.Equal(body, []byte("2345")) || res.Header.Get("Content-Range") != "bytes 2-5/10" {
			t.Fatalf("pass %d: %d %q %v", i, res.StatusCode, body, res.Header)
		}
		c.mu.Lock()
		c.dropLocked(protocol.Hash([]byte("0123456789")))
		c.mu.Unlock()
	}
}
