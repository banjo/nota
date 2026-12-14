package server

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	gosync "sync"
	"time"

	"github.com/banjo/nota/internal/protocol"
	nvault "github.com/banjo/nota/internal/vault"
)

// A first sync on a new device downloads the whole vault at once: GET
// /v1/vaults/{vault}/snapshot answers a tar.gz whose first member is the
// manifest (protocol.Snapshot) and whose other members hold the content
// of the live files. The content comes from the working copy on local
// disk, not from the blob store (a bucket round trip per file is what
// makes a file-by-file first sync slow). The copy is read without the
// workspace lock: a file whose bytes do not hash to the manifest's
// entry (changed since, or the copy is behind) is fetched from the blob
// store instead.

// snapshotConcurrency bounds the blob store fetches of one snapshot.
const snapshotConcurrency = 8

// snapshotBuffer caps the bytes those fetches hold in memory before they
// are written out. A larger blob streams on its own at the end.
const snapshotBuffer = 64 << 20

// snapshotSmall is the size up to which a working-copy file is read
// whole; a larger one is hashed and then streamed from the same open
// file, so a 100 MB attachment never sits in memory.
const snapshotSmall = 4 << 20

// snapshot reads the manifest: every path of the vault and the vault's
// cursor, in one read transaction so both are from the same moment.
func (s *Store) snapshot(ctx context.Context, userID int64, name string) (protocol.Snapshot, error) {
	// ReadOnly makes it a deferred BEGIN (not the DSN's IMMEDIATE): no
	// write lock, and WAL gives the transaction one consistent view.
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return protocol.Snapshot{}, err
	}
	defer tx.Rollback() //nolint:errcheck // read only
	v, err := vaultOf(ctx, tx, userID, name)
	if err != nil {
		return protocol.Snapshot{}, err
	}
	es, err := changes(ctx, tx, v.ID, 0, -1) // LIMIT -1: no limit
	if err != nil {
		return protocol.Snapshot{}, err
	}
	return protocol.Snapshot{Cursor: v.Seq, Entries: es}, nil
}

// getSnapshot is GET /v1/vaults/{vault}/snapshot.
func (s *Server) getSnapshot(w http.ResponseWriter, r *http.Request, p Principal) error {
	ws, err := s.openWS(r, p)
	if err != nil {
		return err
	}
	snap, err := s.store.snapshot(r.Context(), p.UserID, r.PathValue("vault"))
	if err != nil {
		return err
	}
	h := w.Header()
	h.Set("Content-Type", "application/gzip")
	h.Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)

	sw := &snapshotWriter{ctx: r.Context(), srv: s, fsys: ws.client.FS()}
	sw.gz, _ = gzip.NewWriterLevel(w, gzip.BestSpeed)
	sw.tw = tar.NewWriter(sw.gz)
	err = sw.write(snap)
	ri := info(r)
	ri.attrs = append(ri.attrs, "entries", len(snap.Entries), "cursor", snap.Cursor,
		"from_disk", sw.disk, "from_blobs", sw.blobs, "skipped", sw.skipped)
	if err != nil {
		// The status is out: leave the archive unfinished (no tar end, no
		// gzip trailer), which the client reads as a broken download.
		ri.attrs = append(ri.attrs, "err", err.Error())
		return nil
	}
	if err := sw.tw.Close(); err != nil {
		return nil
	}
	_ = sw.gz.Close()
	return nil
}

// snapshotWriter writes one snapshot archive. Only the request's
// goroutine writes to tw; blob fetches run beside it.
type snapshotWriter struct {
	ctx  context.Context
	srv  *Server
	fsys nvault.FS
	gz   *gzip.Writer
	tw   *tar.Writer

	disk, blobs, skipped int
}

func (sw *snapshotWriter) write(snap protocol.Snapshot) error {
	manifest, err := json.Marshal(snap)
	if err != nil {
		return err
	}
	if err := sw.header(protocol.SnapshotManifest, int64(len(manifest)), time.Now()); err != nil {
		return err
	}
	if _, err := sw.tw.Write(manifest); err != nil {
		return err
	}
	fb := newBlobFetches(sw.ctx, sw.srv.blobs)
	defer fb.stop()
	var large []protocol.Entry
	for _, e := range snap.Entries {
		// Paths the working copy never holds (.trash/, Nota's own state)
		// stay out; a client that wants one anyway asks for it alone.
		if e.Deleted || !workPath(e.Path) {
			continue
		}
		ok, err := sw.fromDisk(e)
		if err != nil {
			return err
		}
		if !ok {
			if e.Size > snapshotBuffer {
				large = append(large, e)
			} else {
				fb.start(e)
			}
		}
		for {
			f, ok := fb.ready()
			if !ok {
				break
			}
			if err := sw.fetched(fb, f); err != nil {
				return err
			}
		}
	}
	for {
		f, ok := fb.next()
		if !ok {
			break
		}
		if err := sw.fetched(fb, f); err != nil {
			return err
		}
	}
	for _, e := range large {
		if err := sw.streamBlob(e); err != nil {
			return err
		}
	}
	return nil
}

func (sw *snapshotWriter) header(name string, size int64, mod time.Time) error {
	return sw.tw.WriteHeader(&tar.Header{Typeflag: tar.TypeReg, Name: name, Size: size, Mode: 0o644, ModTime: mod})
}

func (sw *snapshotWriter) member(e protocol.Entry, data []byte) error {
	if err := sw.header(protocol.SnapshotFilePrefix+e.Path, int64(len(data)), e.ModifiedAt); err != nil {
		return err
	}
	_, err := sw.tw.Write(data)
	return err
}

// fromDisk writes e's member from the working copy; ok is false when the
// file there is missing or not the content e names.
func (sw *snapshotWriter) fromDisk(e protocol.Entry) (bool, error) {
	f, err := sw.fsys.Open(e.Path)
	if err != nil {
		return false, nil
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() || st.Size() != e.Size {
		return false, nil
	}
	if e.Size <= snapshotSmall {
		data, err := io.ReadAll(f)
		if err != nil || protocol.Hash(data) != e.Hash {
			return false, nil
		}
		sw.disk++
		return true, sw.member(e, data)
	}
	// Large: hash it first, then stream the same open file. The working
	// copy replaces files by rename, so what this handle reads does not
	// change between the two passes; the second pass checks that anyway.
	rs, ok := f.(io.ReadSeeker)
	if !ok {
		return false, nil
	}
	hs := sha256.New()
	if n, err := io.Copy(hs, rs); err != nil || n != e.Size || hex.EncodeToString(hs.Sum(nil)) != e.Hash {
		return false, nil
	}
	if _, err := rs.Seek(0, io.SeekStart); err != nil {
		return false, nil
	}
	if err := sw.header(protocol.SnapshotFilePrefix+e.Path, e.Size, e.ModifiedAt); err != nil {
		return false, err
	}
	hs.Reset()
	if _, err := io.CopyN(io.MultiWriter(sw.tw, hs), rs, e.Size); err != nil {
		return false, fmt.Errorf("%s: %w", e.Path, err)
	}
	if hex.EncodeToString(hs.Sum(nil)) != e.Hash {
		return false, fmt.Errorf("%s changed on disk while it was sent", e.Path)
	}
	sw.disk++
	return true, nil
}

func (sw *snapshotWriter) fetched(fb *blobFetches, f *blobFetch) error {
	defer fb.release(f)
	if f.err != nil {
		// Leave the member out: the client asks for the file on its own,
		// and that request reports the problem.
		sw.skipped++
		sw.srv.log.Warn("snapshot: blob unavailable", "path", f.ent.Path, "hash", f.ent.Hash, "err", f.err)
		return nil
	}
	sw.blobs++
	return sw.member(f.ent, f.data)
}

// streamBlob copies a blob too large for the fetch buffer straight from
// the blob store into the archive.
func (sw *snapshotWriter) streamBlob(e protocol.Entry) error {
	rc, err := sw.srv.blobs.Open(sw.ctx, e.Hash)
	if err != nil {
		sw.skipped++
		sw.srv.log.Warn("snapshot: blob unavailable", "path", e.Path, "hash", e.Hash, "err", err)
		return nil
	}
	defer rc.Close()
	if err := sw.header(protocol.SnapshotFilePrefix+e.Path, e.Size, e.ModifiedAt); err != nil {
		return err
	}
	if _, err := io.CopyN(sw.tw, rc, e.Size); err != nil {
		return fmt.Errorf("%s: %w", e.Path, err)
	}
	sw.blobs++
	return nil
}

// blobFetch is one file read from the blob store for a snapshot.
type blobFetch struct {
	ent  protocol.Entry
	data []byte
	err  error
}

// blobFetches reads blobs concurrently (snapshotConcurrency at a time,
// at most snapshotBuffer bytes held, one larger blob alone) and hands
// them back in the order they finish.
type blobFetches struct {
	ctx    context.Context
	cancel context.CancelFunc
	blobs  BlobStore
	slots  chan struct{}

	mu      gosync.Mutex
	cond    *gosync.Cond
	held    int64
	stopped bool
	pending int
	done    []*blobFetch
	wg      gosync.WaitGroup
}

func newBlobFetches(ctx context.Context, blobs BlobStore) *blobFetches {
	ctx, cancel := context.WithCancel(ctx)
	fb := &blobFetches{ctx: ctx, cancel: cancel, blobs: blobs, slots: make(chan struct{}, snapshotConcurrency)}
	fb.cond = gosync.NewCond(&fb.mu)
	return fb
}

// start fetches e in the background.
func (fb *blobFetches) start(e protocol.Entry) {
	fb.mu.Lock()
	fb.pending++
	fb.mu.Unlock()
	fb.wg.Add(1)
	go func() {
		defer fb.wg.Done()
		f := &blobFetch{ent: e}
		size := max(e.Size, 1)
		fb.mu.Lock()
		for !fb.stopped && fb.held > 0 && fb.held+size > snapshotBuffer {
			fb.cond.Wait()
		}
		fb.held += size
		fb.mu.Unlock()
		select {
		case fb.slots <- struct{}{}:
			f.data, f.err = fb.read(e)
			<-fb.slots
		case <-fb.ctx.Done():
			f.err = fb.ctx.Err()
		}
		fb.mu.Lock()
		fb.done = append(fb.done, f)
		fb.cond.Broadcast()
		fb.mu.Unlock()
	}()
}

func (fb *blobFetches) read(e protocol.Entry) ([]byte, error) {
	rc, err := fb.blobs.Open(fb.ctx, e.Hash)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, fmt.Errorf("blob %s is missing", e.Hash)
	}
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	var buf bytes.Buffer
	buf.Grow(int(e.Size))
	if _, err := buf.ReadFrom(rc); err != nil {
		return nil, err
	}
	if buf.Len() != int(e.Size) {
		return nil, fmt.Errorf("blob %s has %d bytes, want %d", e.Hash, buf.Len(), e.Size)
	}
	return buf.Bytes(), nil
}

// ready returns a finished fetch without waiting.
func (fb *blobFetches) ready() (*blobFetch, bool) {
	fb.mu.Lock()
	defer fb.mu.Unlock()
	return fb.pop()
}

// next waits for the next fetch; ok is false when none is left.
func (fb *blobFetches) next() (*blobFetch, bool) {
	fb.mu.Lock()
	defer fb.mu.Unlock()
	for len(fb.done) == 0 && fb.pending > 0 {
		fb.cond.Wait()
	}
	return fb.pop()
}

func (fb *blobFetches) pop() (*blobFetch, bool) {
	if len(fb.done) == 0 {
		return nil, false
	}
	f := fb.done[0]
	fb.done = fb.done[1:]
	fb.pending--
	return f, true
}

// release returns a written fetch's bytes to the budget.
func (fb *blobFetches) release(f *blobFetch) {
	fb.mu.Lock()
	fb.held -= max(f.ent.Size, 1)
	f.data = nil
	fb.cond.Broadcast()
	fb.mu.Unlock()
}

// stop cancels what still runs and waits for it.
func (fb *blobFetches) stop() {
	fb.cancel()
	fb.mu.Lock()
	fb.stopped = true
	fb.cond.Broadcast()
	fb.mu.Unlock()
	fb.wg.Wait()
}
