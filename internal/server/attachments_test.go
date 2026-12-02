package server

import (
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/banjo/nota/internal/attachments"
)

func TestAttachments(t *testing.T) {
	e, _ := authEnv(t, Config{Signup: SignupOpen})
	b, tok := webUser(t, e, "anton@example.com")
	var l attachments.List
	if st, m := b.call("GET", api+"/attachments", nil, &l); st != 200 || l.Folder != "" || len(l.Files) != 0 {
		t.Fatalf("empty: %d %v %+v", st, m, l)
	}
	for p, c := range map[string]string{
		"Attachments/bild.png":   "\x89PNG",
		"Attachments/gammal.png": "\x89PNG",
		"Plan.md":                "# Plan\n\n![](Attachments/bild.png)\n",
	} {
		if st, _, perr := e.put(tok, p, 0, c); st != 200 {
			t.Fatalf("put %s: %d %v", p, st, perr)
		}
	}
	if st, m := b.call("GET", api+"/attachments", nil, &l); st != 200 || l.Folder != "Attachments" || len(l.Files) != 2 {
		t.Fatalf("list: %d %v %+v", st, m, l)
	}
	for _, f := range l.Files {
		want := 0
		if f.Name == "bild.png" {
			want = 1
		}
		if len(f.UsedBy) != want || !f.Image {
			t.Errorf("%+v", f)
		}
	}
	var tree Tree
	if st, _ := b.call("GET", api+"/tree", nil, &tree); st != 200 || tree.Attachments != "Attachments" {
		t.Errorf("tree: %d %+v", st, tree.Attachments)
	}
}

func TestWebAPIAttachAnyFile(t *testing.T) {
	e, _ := authEnv(t, Config{Signup: SignupOpen, MaxFileSize: 64})
	b, _ := webUser(t, e, "anton@example.com")
	attach := func(name, body string) (int, string) {
		res, data := b.raw("POST", api+"/attachments?protocol=1&name="+url.QueryEscape(name), body, nil)
		var out AttachResult
		_ = json.Unmarshal([]byte(data), &out)
		return res.StatusCode, out.Path
	}
	if st, p := attach("a.pdf", "%PDF-1.4"); st != 201 || p != "Attachments/a.pdf" {
		t.Fatalf("pdf: %d %q", st, p)
	}
	if st, p := attach("a.pdf", "%PDF-1.5"); st != 201 || p != "Attachments/a 2.pdf" {
		t.Fatalf("pdf again: %d %q", st, p)
	}
	if st, p := attach("Avtal (slutlig) å.docx", "PK"); st != 201 || p != "Attachments/Avtal (slutlig) å.docx" {
		t.Fatalf("docx: %d %q", st, p)
	}
	if st, _ := attach("bild.png", "PNG"); st != 201 {
		t.Fatalf("png: %d", st)
	}
	if st, _ := attach("Plan.md", "# Plan"); st != 400 {
		t.Fatalf("a note: %d", st)
	}
	if st, _ := attach("big.zip", strings.Repeat("x", 65)); st != 413 {
		t.Fatalf("too large: %d", st)
	}

	get := func(u string) http.Header {
		t.Helper()
		res, _ := b.raw("GET", api+"/files/"+u, "", nil)
		if res.StatusCode != 200 {
			t.Fatalf("GET %s: %d", u, res.StatusCode)
		}
		return res.Header
	}
	// Any other file downloads under its own name and never renders here.
	h := get("Attachments/a.pdf?protocol=1")
	if h.Get("Content-Disposition") != "attachment; filename*=UTF-8''a.pdf" ||
		h.Get("Content-Type") != "application/octet-stream" || h.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("pdf headers: %v", h)
	}
	if cd := get("Attachments/Avtal%20%28slutlig%29%20%C3%A5.docx?protocol=1").Get("Content-Disposition"); cd != "attachment; filename*=UTF-8''Avtal%20%28slutlig%29%20%C3%A5.docx" {
		t.Fatalf("encoded name: %q", cd)
	}
	// Images stay inline for <img>, unless a download is asked for.
	if cd := get("Attachments/bild.png?protocol=1").Get("Content-Disposition"); cd != "" {
		t.Fatalf("image inline: %q", cd)
	}
	if cd := get("Attachments/bild.png?protocol=1&download=1").Get("Content-Disposition"); cd != "attachment; filename*=UTF-8''bild.png" {
		t.Fatalf("image download: %q", cd)
	}
}

func TestWebAPIFilePreview(t *testing.T) {
	e, _ := authEnv(t, Config{Signup: SignupOpen})
	b, tok := webUser(t, e, "anton@example.com")
	for p, c := range map[string]string{
		"Attachments/clip.mp4":  "0123456789",
		"Attachments/clip.mp3":  "ID3abc",
		"Attachments/notes.txt": strings.Repeat("line\n", 100),
	} {
		if st, _, perr := e.put(tok, p, 0, c); st != 200 {
			t.Fatalf("put %s: %d %v", p, st, perr)
		}
	}
	// A blob on disk answers a Range request with its part. S3 blobs do
	// not seek, so they answer with the whole file (a follow-up).
	if os.Getenv("NOTA_TEST_BLOBS") == "s3" {
		res, body := b.raw("GET", api+"/files/Attachments/clip.mp4?protocol=1", "", map[string]string{"Range": "bytes=2-5"})
		if res.StatusCode != http.StatusOK || body != "0123456789" || res.Header.Get("Content-Type") != "video/mp4" {
			t.Fatalf("range on s3: %d %q %v", res.StatusCode, body, res.Header)
		}
		return
	}
	res, body := b.raw("GET", api+"/files/Attachments/clip.mp4?protocol=1", "", map[string]string{"Range": "bytes=2-5"})
	if res.StatusCode != http.StatusPartialContent || body != "2345" || res.Header.Get("Content-Range") != "bytes 2-5/10" ||
		res.Header.Get("Content-Type") != "video/mp4" || res.Header.Get("Content-Disposition") == "" {
		t.Fatalf("range: %d %q %v", res.StatusCode, body, res.Header)
	}
	// Audio and video keep their media type; the whole file without Range.
	res, body = b.raw("GET", api+"/files/Attachments/clip.mp3?protocol=1", "", nil)
	if res.StatusCode != 200 || body != "ID3abc" || res.Header.Get("Content-Type") != "audio/mpeg" || res.Header.Get("Accept-Ranges") != "bytes" {
		t.Fatalf("audio: %d %q %v", res.StatusCode, body, res.Header)
	}
	res, body = b.raw("GET", api+"/files/Attachments/notes.txt?protocol=1", "", map[string]string{"Range": "bytes=0-9"})
	if res.StatusCode != http.StatusPartialContent || body != "line\nline\n" || res.Header.Get("Content-Type") != "application/octet-stream" {
		t.Fatalf("text slice: %d %q %v", res.StatusCode, body, res.Header)
	}
	// The web app may ask for a Range across origins.
	res, _ = b.raw("OPTIONS", api+"/files/Attachments/notes.txt", "", map[string]string{"Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "range"})
	if !strings.Contains(res.Header.Get("Access-Control-Allow-Headers"), "Range") {
		t.Fatalf("preflight: %v", res.Header)
	}
}

func TestContentDisposition(t *testing.T) {
	for name, want := range map[string]string{
		"a.pdf":             "attachment; filename*=UTF-8''a.pdf",
		"a b.pdf":           "attachment; filename*=UTF-8''a%20b.pdf",
		"x'y\"z;.txt":       "attachment; filename*=UTF-8''x%27y%22z%3B.txt",
		"Möte.docx":         "attachment; filename*=UTF-8''M%C3%B6te.docx",
		"a-b_c.~v1!#$&+^`|": "attachment; filename*=UTF-8''a-b_c.~v1!#$&+^`|",
	} {
		if got := attachmentDisposition(name); got != want {
			t.Errorf("attachmentDisposition(%q) = %q, want %q", name, got, want)
		}
	}
}
