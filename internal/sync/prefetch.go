package sync

import (
	"context"
	gosync "sync"

	"github.com/banjo/nota/internal/protocol"
)

// DefaultConcurrency is how many file downloads a pull keeps in flight
// when Options.Concurrency is 0.
const DefaultConcurrency = 8

// prefetchBytes caps the content a pull holds in memory ahead of the
// entry it applies: downloads in flight plus results not taken yet. One
// file larger than the cap still downloads, on its own.
const prefetchBytes = 64 << 20

// prefetchWindow is how many entries ahead of the apply position, per
// download slot, the prefetcher looks for files to fetch.
const prefetchWindow = 4

// fetch is one download started ahead of apply.
type fetch struct {
	done chan struct{}
	size int64
	ent  protocol.Entry
	data []byte
	err  error
}

// prefetcher downloads the files of one change-feed page concurrently,
// ahead of apply, which still runs strictly in version order. It only
// starts downloads that apply most likely needs; apply takes the result
// for its entry, or downloads itself when there is none. A download error
// surfaces when apply reaches that entry, exactly as its own Get would.
type prefetcher struct {
	e       *Engine
	ctx     context.Context
	cancel  context.CancelFunc
	entries []protocol.Entry
	limit   int

	mu   gosync.Mutex
	cond *gosync.Cond
	// next is the index of the entry apply handles next; the scheduler
	// never starts anything before it.
	next     int
	inflight int   // downloads running
	held     int64 // bytes running or done but not taken
	fetches  map[int]*fetch
	stopped  bool
	finished chan struct{}
}

// newPrefetcher starts prefetching entries. Call stop when the page is
// done (or the pull returns) to cancel what is still running.
func (e *Engine) newPrefetcher(ctx context.Context, entries []protocol.Entry) *prefetcher {
	limit := e.opts.Concurrency
	if limit <= 0 {
		limit = DefaultConcurrency
	}
	ctx, cancel := context.WithCancel(ctx)
	pf := &prefetcher{e: e, ctx: ctx, cancel: cancel, entries: entries, limit: limit,
		fetches: map[int]*fetch{}, finished: make(chan struct{})}
	pf.cond = gosync.NewCond(&pf.mu)
	go pf.run()
	return pf
}

// stop cancels outstanding downloads and waits for the scheduler.
func (pf *prefetcher) stop() {
	pf.cancel()
	pf.mu.Lock()
	pf.stopped = true
	pf.cond.Broadcast()
	pf.mu.Unlock()
	<-pf.finished
}

// run walks the page in order and starts the downloads.
func (pf *prefetcher) run() {
	defer close(pf.finished)
	window := pf.limit * prefetchWindow
	for i, en := range pf.entries {
		pf.mu.Lock()
		for !pf.stopped && i >= pf.next && (i >= pf.next+window || pf.inflight >= pf.limit) {
			pf.cond.Wait()
		}
		if pf.stopped {
			pf.mu.Unlock()
			return
		}
		if i < pf.next {
			pf.mu.Unlock()
			continue // apply got there first and downloads itself
		}
		pf.mu.Unlock()

		p, ok := pf.e.wants(en)
		if !ok {
			continue
		}
		size := max(en.Size, 1)
		pf.mu.Lock()
		for !pf.stopped && i >= pf.next && pf.held > 0 && pf.held+size > prefetchBytes {
			pf.cond.Wait()
		}
		if pf.stopped {
			pf.mu.Unlock()
			return
		}
		if i < pf.next {
			pf.mu.Unlock()
			continue
		}
		f := &fetch{done: make(chan struct{}), size: size}
		pf.fetches[i] = f
		pf.inflight++
		pf.held += size
		pf.mu.Unlock()
		go pf.download(f, p)
	}
}

func (pf *prefetcher) download(f *fetch, p string) {
	f.ent, f.data, f.err = pf.e.c.Get(pf.ctx, p)
	close(f.done)
	pf.mu.Lock()
	pf.inflight--
	pf.cond.Broadcast()
	pf.mu.Unlock()
}

// take marks entry i as the one apply handles now and returns its
// download, or nil when none was started.
func (pf *prefetcher) take(i int) *fetch {
	pf.mu.Lock()
	defer pf.mu.Unlock()
	pf.next = i + 1
	f := pf.fetches[i]
	delete(pf.fetches, i)
	pf.cond.Broadcast()
	return f
}

// release returns a taken download's bytes to the budget.
func (pf *prefetcher) release(f *fetch) {
	pf.mu.Lock()
	pf.held -= f.size
	pf.cond.Broadcast()
	pf.mu.Unlock()
}

// wait blocks until f is done and returns what Get returned.
func (pf *prefetcher) wait(ctx context.Context, f *fetch) (protocol.Entry, []byte, error) {
	select {
	case <-f.done:
		return f.ent, f.data, f.err
	case <-ctx.Done():
		return protocol.Entry{}, nil, ctx.Err()
	}
}

// wants reports whether apply will most likely download en: a live file
// the state has not seen at this version, missing locally or unchanged
// since its last sync and different from the remote content. It mirrors
// the checks apply makes before its Get; a wrong guess only costs a
// download (or a Get of apply's own).
func (e *Engine) wants(en protocol.Entry) (string, bool) {
	if en.Deleted {
		return "", false
	}
	p, err := protocol.CleanPath(en.Path)
	if err != nil || e.v.Ignored(p, false) {
		return "", false
	}
	r, hasRow, err := e.st.get(p)
	if err != nil || (hasRow && r.Version >= en.Version) {
		return "", false
	}
	data, exists, err := e.readLocal(p)
	if err != nil {
		return "", false
	}
	if !exists {
		return p, true
	}
	h := protocol.Hash(data)
	return p, h != en.Hash && hasRow && !r.Deleted && h == r.BaseHash
}
