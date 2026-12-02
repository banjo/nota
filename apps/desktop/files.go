package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/banjo/nota/internal/vault"
	"github.com/egoist/mygo"
)

// fileScheme serves the vault's images to the window and takes pasted,
// dropped and attached files of any type, streamed by Go rather than sent
// through the bindings:
//
//	GET  notafile://vault/<path>              the image or previewed file at a vault path
//	GET  notafile://vault/<name>?from=<note>  an embed's target (![[name]])
//	GET  notafile://vault/<path>?limit=<n>    its first n bytes (text previews)
//	POST notafile://attach/<name>             saves the body to Attachments/
//
// Previewed files are those vault.PreviewType knows (PDF, text, CSV,
// audio, video); audio and video get their media type and Range. Other
// files are never served to the webview: they open through the OS
// (OpenFile).
//
// WebView2 (Windows) loads them from http://vault.notafile.localhost/ and
// http://attach.notafile.localhost/ (packages/client's mygo.ts).
const fileScheme = "notafile"

// maxAttachment caps a pasted, dropped or attached file, as the server
// does.
const maxAttachment = 100 << 20

// files is the http.Handler of fileScheme.
type files struct{ s *Vault }

func (f files) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if f.s.v == nil {
		http.Error(w, ErrNoVault.Error(), http.StatusServiceUnavailable)
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/")
	switch {
	case r.URL.Host == "vault" && (r.Method == http.MethodGet || r.Method == http.MethodHead):
		f.serve(w, r, name)
	case r.URL.Host == "attach" && r.Method == http.MethodPost:
		f.attach(w, r, name)
	default:
		http.Error(w, "not found", http.StatusNotFound)
	}
}

func (f files) serve(w http.ResponseWriter, r *http.Request, name string) {
	s := f.s
	s.mu.Lock()
	p, err := name, error(nil)
	if from := r.URL.Query().Get("from"); from != "" {
		p, err = s.v.FindFile(name, from)
	} else if !s.v.HasFile(name) {
		err = vault.ErrNotFound
	}
	ct := vault.ImageType(p)
	if err == nil && ct == "" && vault.PreviewType(p) == "" {
		err = vault.ErrNotFound
	}
	var file fs.File
	if err == nil {
		file, err = s.v.OpenFile(p)
	}
	s.mu.Unlock()
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	defer file.Close()
	if ct == "" {
		ct = vault.MediaType(p)
	}
	if ct == "" {
		ct = "application/octet-stream"
	}
	content, err := seekable(file, r.URL.Query().Get("limit"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	h := w.Header()
	h.Set("Content-Type", ct)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	h.Set("Cache-Control", "no-cache")
	// ServeContent answers Range requests (206): a video seeks without
	// reading the whole file.
	http.ServeContent(w, r, "", time.Time{}, content)
}

// seekable is what serve sends of an open file: the first limit bytes
// when a text preview asks for ?limit=N, else the file itself.
func seekable(file fs.File, limit string) (io.ReadSeeker, error) {
	if n, err := strconv.ParseInt(limit, 10, 64); err == nil && n >= 0 {
		data, err := io.ReadAll(io.LimitReader(file, n))
		return bytes.NewReader(data), err
	}
	if rs, ok := file.(io.ReadSeeker); ok {
		return rs, nil
	}
	data, err := io.ReadAll(file)
	return bytes.NewReader(data), err
}

// appOrigin reports whether a request with this Origin header may save
// files: only the app's own page may. A UI plugin's sandbox (an opaque
// origin, "null") or any other page may not (docs/plugins.md). The page
// is mygo://localhost, http://mygo.localhost where the webview serves
// custom schemes over http (WebView2), or the dev server under
// `mygo dev`. Webviews that send no Origin to a scheme handler are
// let through: their sandboxed frames are also kept out by the
// sandbox's CSP (connect-src 'none').
func appOrigin(origin string) bool {
	switch origin {
	case "", "mygo://localhost", "http://mygo.localhost":
		return true
	}
	if mygo.IsDev() {
		if u, err := url.Parse(os.Getenv("MYGO_DEV_URL")); err == nil && u.Host != "" && origin == u.Scheme+"://"+u.Host {
			return true
		}
	}
	return false
}

func (f files) attach(w http.ResponseWriter, r *http.Request, name string) {
	if !appOrigin(r.Header.Get("Origin")) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, maxAttachment+1))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if len(data) > maxAttachment {
		http.Error(w, "the file is larger than 100 MB", http.StatusRequestEntityTooLarge)
		return
	}
	s := f.s
	s.mu.Lock()
	p, err := s.v.SaveAttachment(name, data)
	s.mu.Unlock()
	if err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, vault.ErrNotNote) || errors.Is(err, vault.ErrInvalidPath) {
			status = http.StatusBadRequest
		}
		http.Error(w, strings.TrimPrefix(err.Error(), "vault: "), status)
		return
	}
	s.changes.add(p)
	h := w.Header()
	h.Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(map[string]string{"path": p})
}
