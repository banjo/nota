package sync

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/banjo/nota/internal/protocol"
)

// A device that never synced downloads the vault in one request: the
// server's snapshot (GET …/snapshot, a tar.gz of a manifest and the
// content of every live file) instead of one GET per file. Each file
// goes through apply exactly as a download from the change feed would,
// so a file that already exists locally with other content is left for
// the push/merge path just the same. When the archive is complete the
// cursor moves to the manifest's; the normal pull then fetches what
// changed since. Anything that goes wrong with the archive itself (an
// old server without the endpoint, a broken download) leaves the cursor
// at 0, and the normal pull goes over every entry, skipping those the
// snapshot already applied.

// snapshotMaxFile bounds one member read into memory, far above the
// server's file size limit.
const snapshotMaxFile = 1 << 30

// snapshot applies the server's snapshot. It returns an error only for
// what would also fail the change feed's apply (the local disk, the
// state, a cancelled pass); problems with the archive fall back to the
// normal pull. held reports entries that could not be applied (see
// errHold): the cursor stays before the first of them.
func (e *Engine) snapshot(ctx context.Context, res *Result) (held bool, err error) {
	start := time.Now()
	body, err := e.c.Snapshot(ctx)
	if err != nil {
		if ctx.Err() != nil {
			return false, ctx.Err()
		}
		e.log.Debug("sync: no snapshot, pulling file by file", "err", err)
		return false, nil
	}
	defer body.Close()
	sr, err := openSnapshot(body)
	if err != nil {
		if ctx.Err() != nil {
			return false, ctx.Err()
		}
		e.log.Debug("sync: unreadable snapshot, pulling file by file", "err", err)
		return false, nil
	}
	entries := sr.manifest.Entries
	// The archive pays when most of it is new here. A device whose first
	// pass just uploaded the vault has it all already: drop the download
	// (closing the body stops the server) and pull what is missing.
	var total, need int64
	for _, en := range entries {
		if en.Deleted {
			continue
		}
		total += en.Size
		if _, ok := e.wants(en); ok {
			need += en.Size
		}
	}
	if need*2 < total {
		e.log.Debug("sync: snapshot mostly here already, pulling file by file", "need", need, "total", total)
		return false, nil
	}
	byPath := make(map[string]int, len(entries))
	movedTo := map[string]protocol.Entry{}
	for i, en := range entries {
		byPath[en.Path] = i
		if en.MovedFrom != "" && !en.Deleted {
			movedTo[en.MovedFrom] = en
		}
	}
	done := make([]bool, len(entries))
	hold := int64(-1)
	holdAt := func(en protocol.Entry) {
		if hold < 0 || en.Version-1 < hold {
			hold = en.Version - 1
		}
	}
	members := 0
	for {
		p, data, err := sr.next()
		if err == io.EOF {
			break
		}
		if err != nil {
			if ctx.Err() != nil {
				return false, ctx.Err()
			}
			// Keep what was applied (its rows are recorded) and leave the
			// cursor alone: the normal pull does the rest.
			msg := "sync: snapshot broke off, pulling the rest file by file"
			if members == 0 {
				e.log.Debug(msg, "err", err)
			} else {
				e.log.Info(msg, "applied", members, "entries", len(entries), "err", err)
			}
			return false, nil
		}
		i, ok := byPath[p]
		if !ok || done[i] {
			continue
		}
		en := entries[i]
		if en.Deleted || int64(len(data)) != en.Size || protocol.Hash(data) != en.Hash {
			continue // fetched on its own below
		}
		err = e.apply(ctx, en, movedTo, doneFetch(en, data), res)
		if errors.Is(err, errHold) {
			holdAt(en)
			err = nil
		}
		if err != nil {
			return false, err
		}
		done[i] = true
		members++
	}

	// The entries without a member: tombstones, paths the server's
	// working copy does not hold, members that did not check out. In
	// version order, downloaded ahead like a page of the change feed.
	var rest []protocol.Entry
	for i, en := range entries {
		if !done[i] {
			rest = append(rest, en)
		}
	}
	pf := e.newPrefetcher(ctx, rest)
	for i, en := range rest {
		f := pf.take(i)
		err := e.apply(ctx, en, movedTo, f, res)
		if f != nil {
			pf.release(f)
		}
		if errors.Is(err, errHold) {
			holdAt(en)
			err = nil
		}
		if err != nil {
			pf.stop()
			return false, err
		}
	}
	pf.stop()
	cursor := sr.manifest.Cursor
	if hold >= 0 {
		cursor = min(cursor, hold)
	}
	e.log.Debug("sync: snapshot applied", "entries", len(entries), "members", members,
		"fetched", len(rest), "cursor", cursor, "duration", time.Since(start).Round(time.Millisecond))
	return hold >= 0, e.st.setCursor(cursor)
}

// doneFetch is a finished download holding data.
func doneFetch(en protocol.Entry, data []byte) *fetch {
	f := &fetch{done: make(chan struct{}), size: en.Size, ent: en, data: data}
	close(f.done)
	return f
}

// snapshotReader reads a snapshot archive.
type snapshotReader struct {
	gz       *gzip.Reader
	tr       *tar.Reader
	manifest protocol.Snapshot
}

// openSnapshot reads the archive up to and including the manifest.
func openSnapshot(r io.Reader) (*snapshotReader, error) {
	gz, err := gzip.NewReader(r)
	if err != nil {
		return nil, fmt.Errorf("snapshot: %w", err)
	}
	gz.Multistream(false)
	sr := &snapshotReader{gz: gz, tr: tar.NewReader(gz)}
	h, err := sr.tr.Next()
	if err != nil {
		return nil, fmt.Errorf("snapshot: %w", err)
	}
	if h.Name != protocol.SnapshotManifest {
		return nil, fmt.Errorf("snapshot: first member is %q, not the manifest", h.Name)
	}
	if err := json.NewDecoder(sr.tr).Decode(&sr.manifest); err != nil {
		return nil, fmt.Errorf("snapshot: manifest: %w", err)
	}
	return sr, nil
}

// next returns the path and content of the next file; io.EOF at the
// end of a complete archive. Other members are skipped.
func (sr *snapshotReader) next() (string, []byte, error) {
	for {
		h, err := sr.tr.Next()
		if err != nil {
			if err == io.EOF {
				// The tar end can also be where a cut-off stream happens to
				// stop: only the gzip trailer (length and CRC) proves the
				// archive complete.
				if _, err := io.Copy(io.Discard, sr.gz); err != nil {
					return "", nil, fmt.Errorf("snapshot: %w", err)
				}
				return "", nil, io.EOF
			}
			return "", nil, fmt.Errorf("snapshot: %w", err)
		}
		p, ok := strings.CutPrefix(h.Name, protocol.SnapshotFilePrefix)
		if !ok || h.Typeflag != tar.TypeReg || h.Size < 0 || h.Size > snapshotMaxFile {
			continue
		}
		data := make([]byte, h.Size)
		if _, err := io.ReadFull(sr.tr, data); err != nil {
			return "", nil, fmt.Errorf("snapshot: %s: %w", p, err)
		}
		return p, data, nil
	}
}
