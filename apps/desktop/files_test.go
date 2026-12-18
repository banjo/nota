package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/egoist/mygo"
)

func scheme(t *testing.T, s *Vault, method, url, body string) *httptest.ResponseRecorder {
	t.Helper()
	w := httptest.NewRecorder()
	files{s}.ServeHTTP(w, httptest.NewRequest(method, url, strings.NewReader(body)))
	return w
}

func TestFileSchemePreviews(t *testing.T) {
	s, _, _ := testVault(t, map[string]string{
		"Attachments/notes.txt": "line 1\nline 2\nline 3\n",
		"Attachments/clip.mp4":  "0123456789",
		"Attachments/clip.mp3":  "ID3",
	})
	// A text preview reads a slice, never the whole file.
	if w := scheme(t, s, "GET", "notafile://vault/Attachments/notes.txt?limit=6", ""); w.Code != 200 || w.Body.String() != "line 1" {
		t.Fatalf("limit: %d %q", w.Code, w.Body)
	}
	// Video and audio get their media type, and a Range request a part.
	r := httptest.NewRequest("GET", "notafile://vault/Attachments/clip.mp4", nil)
	r.Header.Set("Range", "bytes=2-4")
	w := httptest.NewRecorder()
	files{s}.ServeHTTP(w, r)
	if w.Code != http.StatusPartialContent || w.Body.String() != "234" || w.Header().Get("Content-Type") != "video/mp4" ||
		w.Header().Get("Content-Range") != "bytes 2-4/10" {
		t.Fatalf("range: %d %q %v", w.Code, w.Body, w.Header())
	}
	if w := scheme(t, s, "GET", "notafile://vault/Attachments/clip.mp3", ""); w.Code != 200 || w.Header().Get("Content-Type") != "audio/mpeg" {
		t.Fatalf("audio: %d %v", w.Code, w.Header())
	}
}

func TestFileScheme(t *testing.T) {
	s, dir, changed := testVault(t, map[string]string{
		"Projekt/Plan.md":        "# Plan\n",
		"Projekt/skiss.png":      "PNG",
		"Attachments/Möte 1.svg": "<svg/>",
		".nota/secret.png":       "no",
		"Projekt/page.html":      "<script>",
		"Projekt/arkiv.zip":      "PK",
	})
	// A vault path, as ![](…) resolves it.
	w := scheme(t, s, "GET", "notafile://vault/Projekt/skiss.png", "")
	if w.Code != 200 || w.Body.String() != "PNG" || w.Header().Get("Content-Type") != "image/png" ||
		w.Header().Get("X-Content-Type-Options") != "nosniff" || !strings.Contains(w.Header().Get("Content-Security-Policy"), "sandbox") {
		t.Fatalf("image: %d %q %v", w.Code, w.Body, w.Header())
	}
	// An embed's target, found from its note.
	if w := scheme(t, s, "GET", "notafile://vault/M%C3%B6te%201.svg?from=Projekt/Plan.md", ""); w.Code != 200 || w.Body.String() != "<svg/>" || w.Header().Get("Content-Type") != "image/svg+xml" {
		t.Fatalf("by name: %d %q", w.Code, w.Body)
	}
	// An HTML page is read by its card, never rendered from the scheme.
	if w := scheme(t, s, "GET", "notafile://vault/Projekt/page.html", ""); w.Code != 200 || w.Header().Get("Content-Type") != "application/octet-stream" ||
		!strings.Contains(w.Header().Get("Content-Security-Policy"), "sandbox") {
		t.Fatalf("html: %d %v", w.Code, w.Header())
	}
	// Nothing else: not Nota's own files, not other types, not outside.
	for _, u := range []string{
		"notafile://vault/.nota/secret.png",
		"notafile://vault/Projekt/arkiv.zip",
		"notafile://vault/Projekt/Plan.md",
		"notafile://vault/../x.png",
		"notafile://vault/saknas.png",
		"notafile://other/Projekt/skiss.png",
	} {
		if w := scheme(t, s, "GET", u, ""); w.Code != 404 {
			t.Errorf("%s: %d", u, w.Code)
		}
	}

	// A pasted image: saved under a free name, and the tree hears of it.
	w = scheme(t, s, "POST", "notafile://attach/skiss.png", "NEW")
	if w.Code != 201 || !strings.Contains(w.Body.String(), `"path":"Attachments/skiss.png"`) {
		t.Fatalf("attach: %d %q", w.Code, w.Body)
	}
	if got := read(t, dir, "Attachments/skiss.png"); got != "NEW" {
		t.Fatalf("saved %q", got)
	}
	if c := changed(); !slices.Equal(c, []string{"Attachments/skiss.png"}) {
		t.Fatalf("changed = %v", c)
	}
	// Only the app's own page may save files: not a plugin's sandbox
	// (Origin: null) and not another page.
	for _, origin := range []string{"null", "https://evil.example", "notafile://vault"} {
		req := httptest.NewRequest("POST", "notafile://attach/evil.png", strings.NewReader("X"))
		req.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		files{s}.ServeHTTP(w, req)
		if w.Code != http.StatusForbidden {
			t.Fatalf("attach from %s: %d", origin, w.Code)
		}
	}
	req := httptest.NewRequest("POST", "notafile://attach/ok.png", strings.NewReader("Y"))
	req.Header.Set("Origin", "mygo://localhost")
	ok := httptest.NewRecorder()
	files{s}.ServeHTTP(ok, req)
	if ok.Code != http.StatusCreated {
		t.Fatalf("attach from the app's page: %d %q", ok.Code, ok.Body)
	}
	if _, err := os.Stat(filepath.Join(dir, "Attachments", "evil.png")); !os.IsNotExist(err) {
		t.Fatalf("a refused attach was saved: %v", err)
	}
	changed()
	if w := scheme(t, s, "POST", "notafile://attach/x.md", "# Note"); w.Code != http.StatusBadRequest {
		t.Fatalf("a note: %d", w.Code)
	}
	// Any other file is attached too; it opens through the OS, so the
	// webview is never served it.
	w = scheme(t, s, "POST", "notafile://attach/Kontrakt.pdf", "%PDF")
	if w.Code != 201 || !strings.Contains(w.Body.String(), `"path":"Attachments/Kontrakt.pdf"`) {
		t.Fatalf("attach pdf: %d %q", w.Code, w.Body)
	}
	if got := read(t, dir, "Attachments/Kontrakt.pdf"); got != "%PDF" {
		t.Fatalf("saved %q", got)
	}
	if c := changed(); !slices.Equal(c, []string{"Attachments/Kontrakt.pdf"}) {
		t.Fatalf("changed = %v", c)
	}
	// A PDF previews in its card, as plain bytes the webview can't render.
	if w := scheme(t, s, "GET", "notafile://vault/Attachments/Kontrakt.pdf", ""); w.Code != 200 || w.Body.String() != "%PDF" ||
		w.Header().Get("Content-Type") != "application/octet-stream" || !strings.Contains(w.Header().Get("Content-Security-Policy"), "sandbox") {
		t.Fatalf("pdf preview: %d %q %v", w.Code, w.Body, w.Header())
	}

	// A document that does not preview (docx) stays the OS's.
	if w := scheme(t, s, "POST", "notafile://attach/Brev.docx", "PK"); w.Code != 201 {
		t.Fatalf("attach docx: %d", w.Code)
	}
	changed()
	if w := scheme(t, s, "GET", "notafile://vault/Attachments/Brev.docx", ""); w.Code != 404 {
		t.Fatalf("served a docx: %d", w.Code)
	}

	// An image changed by another program (or sync) reloads in notes.
	s.applyFileEvents([]mygo.FileEvent{{Op: mygo.FileWrite, Path: "Projekt/skiss.png"}, {Op: mygo.FileWrite, Path: "Projekt/page.html"}})
	if c := changed(); !slices.Equal(c, []string{"Projekt/skiss.png"}) {
		t.Fatalf("changed after an outside edit = %v", c)
	}
}
