package server

import (
	"container/list"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/banjo/nota/internal/protocol"
)

// DefaultBlobCache is the size cap of CachedBlobs when none is set.
const DefaultBlobCache = 1 << 30

// blobCacheFillTimeout bounds one download into the cache, so a stalled
// bucket response cannot hold a hash's fill forever.
const blobCacheFillTimeout = 10 * time.Minute

// CachedBlobs is a BlobStore that keeps a local, content-addressed copy
// of what it reads from another store (a bucket). Blobs never change
// under their hash, so the cache needs no invalidation: Open serves a
// cached blob from disk (an *os.File, which seeks, so Range requests
// work), and on a miss downloads the blob from the inner store into the
// cache, checking it against its hash, before serving it. Put writes
// through to both, Delete removes from both; Stat and Walk ask the inner
// store, which stays the truth.
//
// The cache keeps at most max bytes and evicts the least recently used
// blobs to stay under it. Its directory has DiskBlobs' layout
// (<dir>/ab/abcdef…, written to tmp/ and renamed into place).
type CachedBlobs struct {
	inner BlobStore
	disk  *DiskBlobs
	max   int64
	log   *slog.Logger

	mu    sync.Mutex
	index map[string]*list.Element // of *cacheEntry; front = most recent
	lru   *list.List
	total int64
	fills map[string]*cacheFill
}

type cacheEntry struct {
	hash    string
	size    int64
	touched time.Time
}

// cacheFill is a download of one blob into the cache; concurrent misses
// of the same hash wait for the same fill.
type cacheFill struct {
	done chan struct{}
	err  error
}

// errCacheWrite marks a fill that failed on the cache side (disk full):
// Open then streams from the inner store instead.
var errCacheWrite = errors.New("blob cache write failed")

// NewCachedBlobs wraps inner with a cache in dir of at most max bytes.
// It indexes what dir already holds, evicting the oldest files if they
// are over max.
func NewCachedBlobs(inner BlobStore, dir string, max int64, log *slog.Logger) (*CachedBlobs, error) {
	if max <= 0 {
		return nil, errors.New("server: blob cache: size must be positive")
	}
	if log == nil {
		log = slog.Default()
	}
	disk, err := NewDiskBlobs(dir)
	if err != nil {
		return nil, err
	}
	// Temp files of a process that died are garbage.
	if ents, err := os.ReadDir(filepath.Join(dir, "tmp")); err == nil {
		for _, e := range ents {
			_ = os.Remove(filepath.Join(dir, "tmp", e.Name()))
		}
	}
	c := &CachedBlobs{inner: inner, disk: disk, max: max, log: log,
		index: map[string]*list.Element{}, lru: list.New(), fills: map[string]*cacheFill{}}
	var found []cacheEntry
	if err := disk.Walk(context.Background(), func(b BlobInfo) error {
		found = append(found, cacheEntry{hash: b.Hash, size: b.Size, touched: b.Modified})
		return nil
	}); err != nil {
		return nil, fmt.Errorf("server: blob cache: %w", err)
	}
	// Oldest first, so the newest end up at the front.
	slices.SortFunc(found, func(a, b cacheEntry) int { return a.touched.Compare(b.touched) })
	c.mu.Lock()
	for _, e := range found {
		c.insertLocked(e.hash, e.size, e.touched)
	}
	evicted := c.evictLocked("")
	c.mu.Unlock()
	c.remove(evicted)
	return c, nil
}

// Inner returns the wrapped store.
func (c *CachedBlobs) Inner() BlobStore { return c.inner }

// String names the inner store for logs.
func (c *CachedBlobs) String() string {
	if s, ok := c.inner.(fmt.Stringer); ok {
		return s.String()
	}
	return "cached blobs"
}

// Ready asks the inner store, when it can tell.
func (c *CachedBlobs) Ready(ctx context.Context) error {
	if r, ok := c.inner.(interface{ Ready(context.Context) error }); ok {
		return r.Ready(ctx)
	}
	return nil
}

// Size returns the bytes cached and the cap.
func (c *CachedBlobs) Size() (cached, max int64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.total, c.max
}

// Has reports whether hash is cached.
func (c *CachedBlobs) Has(hash string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	_, ok := c.index[hash]
	return ok
}

// insertLocked adds or refreshes an entry at the front.
func (c *CachedBlobs) insertLocked(hash string, size int64, touched time.Time) {
	if el, ok := c.index[hash]; ok {
		e := el.Value.(*cacheEntry)
		c.total += size - e.size
		e.size, e.touched = size, touched
		c.lru.MoveToFront(el)
		return
	}
	c.index[hash] = c.lru.PushFront(&cacheEntry{hash: hash, size: size, touched: touched})
	c.total += size
}

func (c *CachedBlobs) dropLocked(hash string) bool {
	el, ok := c.index[hash]
	if !ok {
		return false
	}
	c.total -= el.Value.(*cacheEntry).size
	c.lru.Remove(el)
	delete(c.index, hash)
	return true
}

// evictLocked drops the least recently used entries (never keep) until
// the cache is under its cap, and returns them for remove.
func (c *CachedBlobs) evictLocked(keep string) []string {
	var out []string
	for el := c.lru.Back(); el != nil && c.total > c.max; {
		prev := el.Prev()
		e := el.Value.(*cacheEntry)
		if e.hash != keep {
			c.dropLocked(e.hash)
			out = append(out, e.hash)
		}
		el = prev
	}
	return out
}

// remove deletes cache files outside the lock. A file still open by a
// request stays readable until it is closed.
func (c *CachedBlobs) remove(hashes []string) {
	for _, h := range hashes {
		if err := c.disk.Delete(context.Background(), h); err != nil {
			c.log.Warn("blob cache: removing a file", "hash", h, "err", err)
		}
	}
}

// hit opens a cached blob, or returns nil.
func (c *CachedBlobs) hit(hash string) *os.File {
	c.mu.Lock()
	el, ok := c.index[hash]
	c.mu.Unlock()
	if !ok {
		return nil
	}
	f, err := os.Open(c.disk.path(hash))
	if err != nil {
		// Gone behind our back (removed by hand): forget it.
		c.mu.Lock()
		c.dropLocked(hash)
		c.mu.Unlock()
		return nil
	}
	now := time.Now()
	c.mu.Lock()
	e := el.Value.(*cacheEntry)
	touch := now.Sub(e.touched) > time.Minute
	if cur, still := c.index[hash]; still && cur == el {
		e.touched = now
		c.lru.MoveToFront(el)
	}
	c.mu.Unlock()
	// The file time is the recency order after a restart; a minute's
	// precision is plenty and spares a syscall per hit.
	if touch {
		_ = os.Chtimes(c.disk.path(hash), now, now)
	}
	return f
}

// Open implements BlobStore.
func (c *CachedBlobs) Open(ctx context.Context, hash string) (io.ReadCloser, error) {
	if !protocol.ValidHash(hash) {
		return nil, &fs.PathError{Op: "open", Path: hash, Err: fs.ErrNotExist}
	}
	if f := c.hit(hash); f != nil {
		return f, nil
	}
	c.mu.Lock()
	fl, ok := c.fills[hash]
	if !ok {
		fl = &cacheFill{done: make(chan struct{})}
		c.fills[hash] = fl
		// The fill outlives a request that gives up: the next one (or
		// a concurrent one) gets the cached blob.
		fctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), blobCacheFillTimeout)
		go func() {
			defer cancel()
			fl.err = c.fill(fctx, hash)
			c.mu.Lock()
			delete(c.fills, hash)
			c.mu.Unlock()
			close(fl.done)
		}()
	}
	c.mu.Unlock()
	select {
	case <-fl.done:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	if fl.err == nil {
		if f := c.hit(hash); f != nil {
			return f, nil
		}
	} else if !errors.Is(fl.err, errCacheWrite) {
		return nil, fl.err
	}
	// Not cacheable (disk full, larger than the cache, evicted at once):
	// stream from the inner store.
	return c.inner.Open(ctx, hash)
}

// fill downloads a blob from the inner store into the cache. The bytes
// are checked against the hash before the file is renamed into place,
// so the cache never holds content under a wrong name.
func (c *CachedBlobs) fill(ctx context.Context, hash string) error {
	rc, err := c.inner.Open(ctx, hash)
	if err != nil {
		return err
	}
	defer rc.Close()
	f, err := os.CreateTemp(filepath.Join(c.disk.dir, "tmp"), "fill-*")
	if err != nil {
		return fmt.Errorf("%w: %v", errCacheWrite, err)
	}
	tmp := f.Name()
	defer os.Remove(tmp) // a no-op once renamed
	h := sha256.New()
	cw := &cacheWriter{w: f}
	n, err := io.Copy(io.MultiWriter(cw, h), io.LimitReader(rc, c.max+1))
	if err != nil {
		f.Close()
		return err // the inner store failed mid-way
	}
	if n > c.max {
		f.Close()
		return fmt.Errorf("%w: blob %s is larger than the cache", errCacheWrite, hash)
	}
	if got := hex.EncodeToString(h.Sum(nil)); got != hash {
		f.Close()
		c.log.Error("blob cache: content does not match its hash", "hash", hash, "got", got)
		return fmt.Errorf("server: blob %s: stored content does not match its hash (got %s)", hash, got)
	}
	return c.commit(f, cw.err, tmp, hash, n)
}

// commit syncs and closes a complete, verified temp file and renames it
// into the cache, evicting what no longer fits.
func (c *CachedBlobs) commit(f *os.File, werr error, tmp, hash string, size int64) error {
	err := werr
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	dst := c.disk.path(hash)
	if err == nil {
		err = os.MkdirAll(filepath.Dir(dst), 0o755)
	}
	if err == nil {
		err = os.Rename(tmp, dst) // same content either way when two race
	}
	if err != nil {
		c.log.Warn("blob cache: write failed, serving from the store", "hash", hash, "err", err)
		return fmt.Errorf("%w: %v", errCacheWrite, err)
	}
	c.mu.Lock()
	c.insertLocked(hash, size, time.Now())
	evicted := c.evictLocked(hash)
	c.mu.Unlock()
	c.remove(evicted)
	return nil
}

// cacheWriter remembers the first write error and swallows the rest, so
// a full cache disk does not fail the read or upload it copies.
type cacheWriter struct {
	w   io.Writer
	err error
}

func (cw *cacheWriter) Write(p []byte) (int, error) {
	if cw.err == nil {
		_, cw.err = cw.w.Write(p)
	}
	return len(p), nil
}

// Put implements BlobStore: the inner store first, then the cache, from
// a copy taken while the inner store reads. A cache failure never fails
// the upload.
func (c *CachedBlobs) Put(ctx context.Context, r io.Reader, limit int64) (string, int64, error) {
	f, err := os.CreateTemp(filepath.Join(c.disk.dir, "tmp"), "put-*")
	if err != nil {
		c.log.Warn("blob cache: write failed", "err", err)
		return c.inner.Put(ctx, r, limit)
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	h := sha256.New()
	cw := &cacheWriter{w: f}
	hash, n, err := c.inner.Put(ctx, io.TeeReader(r, io.MultiWriter(cw, h)), limit)
	if err != nil || n > c.max || hex.EncodeToString(h.Sum(nil)) != hash {
		f.Close()
		return hash, n, err
	}
	_ = c.commit(f, cw.err, tmp, hash, n)
	return hash, n, nil
}

// Delete implements BlobStore: from the inner store, then the cache.
func (c *CachedBlobs) Delete(ctx context.Context, hash string) error {
	if err := c.inner.Delete(ctx, hash); err != nil {
		return err
	}
	c.mu.Lock()
	c.dropLocked(hash)
	c.mu.Unlock()
	return c.disk.Delete(ctx, hash)
}

// Stat implements BlobStore (the inner store).
func (c *CachedBlobs) Stat(ctx context.Context, hash string) (BlobInfo, error) {
	return c.inner.Stat(ctx, hash)
}

// Walk implements BlobStore (the inner store).
func (c *CachedBlobs) Walk(ctx context.Context, fn func(BlobInfo) error) error {
	return c.inner.Walk(ctx, fn)
}
