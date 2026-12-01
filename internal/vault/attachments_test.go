package vault

import (
	"errors"
	"io/fs"
	"testing"
)

func TestImageType(t *testing.T) {
	for name, want := range map[string]string{
		"a.png": "image/png", "B.JPG": "image/jpeg", "c.svg": "image/svg+xml",
		"d.md": "", "e.pdf": "", "png": "",
	} {
		if got := ImageType(name); got != want {
			t.Errorf("ImageType(%q) = %q, want %q", name, got, want)
		}
	}
}

func TestSaveAttachment(t *testing.T) {
	v, err := OpenFS(NewMemFS(map[string]string{"Attachments/a.png": "old"}), "mem", Options{})
	if err != nil {
		t.Fatal(err)
	}
	if p, err := v.SaveAttachment("b.png", []byte("b")); err != nil || p != "Attachments/b.png" {
		t.Fatalf("new name: %q %v", p, err)
	}
	if p, err := v.SaveAttachment("../../x/a.png", []byte("a")); err != nil || p != "Attachments/a 2.png" {
		t.Fatalf("taken name, path dropped: %q %v", p, err)
	}
	if data, _ := v.ReadFile("Attachments/a.png"); string(data) != "old" {
		t.Fatalf("overwrote: %q", data)
	}
	for _, name := range []string{"x.md", "X.MD", "", ".png", ".env", "dir/"} {
		if _, err := v.SaveAttachment(name, nil); err == nil {
			t.Errorf("SaveAttachment(%q) succeeded", name)
		}
	}
	if _, err := v.SaveAttachment("x.md", nil); !errors.Is(err, ErrNotNote) {
		t.Errorf("x.md: %v", err)
	}

	// Obsidian's lower-case folder is used rather than a second one.
	v, _ = OpenFS(NewMemFS(map[string]string{"attachments/a.png": "a"}), "mem", Options{})
	if p, err := v.SaveAttachment("b.png", nil); err != nil || p != "attachments/b.png" {
		t.Fatalf("other case: %q %v", p, err)
	}
}

func TestSaveAttachmentAnyFile(t *testing.T) {
	v, err := OpenFS(NewMemFS(map[string]string{"Notes.md": ""}), "mem", Options{})
	if err != nil {
		t.Fatal(err)
	}
	if p, err := v.SaveAttachment("a.pdf", []byte("%PDF")); err != nil || p != "Attachments/a.pdf" {
		t.Fatalf("first pdf: %q %v", p, err)
	}
	if p, err := v.SaveAttachment("a.pdf", []byte("%PDF")); err != nil || p != "Attachments/a 2.pdf" {
		t.Fatalf("second pdf: %q %v", p, err)
	}
	for name, want := range map[string]string{
		"Avtal (slutlig).docx": "Attachments/Avtal (slutlig).docx",
		"data.tar.gz":          "Attachments/data.tar.gz",
		"README":               "Attachments/README",
		"run.exe":              "Attachments/run.exe",
	} {
		if p, err := v.SaveAttachment(name, []byte("x")); err != nil || p != want {
			t.Errorf("SaveAttachment(%q) = %q, %v; want %q", name, p, err, want)
		}
	}
	if data, _ := v.ReadFile("Attachments/a 2.pdf"); string(data) != "%PDF" {
		t.Fatalf("bytes: %q", data)
	}
}

func TestIsExecutable(t *testing.T) {
	for _, c := range []struct {
		name string
		mode fs.FileMode
		want bool
	}{
		{"a.pdf", 0o644, false},
		{"a.docx", 0o600, false},
		{"README", 0o644, false},
		{"a.png", 0o644, false},
		{"Setup.EXE", 0o644, true},
		{"x.app", 0o644, true},
		{"evil.command", 0o644, true},
		{"run.sh", 0o644, true},
		{"run.bat", 0o644, true},
		{"run.cmd", 0o644, true},
		{"run.ps1", 0o644, true},
		{"tool.jar", 0o644, true},
		{"i.msi", 0o644, true},
		{"i.dmg", 0o644, true},
		{"i.pkg", 0o644, true},
		{"a.pdf", 0o755, true},
		{"binary", 0o700, true},
		{"group", 0o650, true},
		{"x.app", fs.ModeDir | 0o755, true},
	} {
		if got := IsExecutable(c.name, c.mode); got != c.want {
			t.Errorf("IsExecutable(%q, %v) = %v, want %v", c.name, c.mode, got, c.want)
		}
	}
}

func TestFindFile(t *testing.T) {
	v, err := OpenFS(NewMemFS(map[string]string{
		"Projekt/Plan.md":         "",
		"Projekt/skiss.png":       "",
		"Attachments/logo.png":    "",
		"Arkiv/2024/bild.png":     "",
		"Arkiv/bild.png":          "",
		"djup/a/b/unik.jpg":       "",
		".nota/x.png":             "",
		".trash/borta.png":        "",
		"Attachments/Möte 1.webp": "",
	}), "mem", Options{})
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct{ target, from, want string }{
		{"Projekt/skiss.png", "", "Projekt/skiss.png"},
		{"skiss.png", "Projekt/Plan.md", "Projekt/skiss.png"},
		{"logo.png", "Projekt/Plan.md", "Attachments/logo.png"},
		{"bild.png", "Projekt/Plan.md", "Arkiv/bild.png"},
		{"2024/bild.png", "", "Arkiv/2024/bild.png"},
		{"UNIK.JPG", "", "djup/a/b/unik.jpg"},
		{"Mo\u0308te 1.webp", "", "Attachments/Möte 1.webp"},
	} {
		if got, err := v.FindFile(c.target, c.from); err != nil || got != c.want {
			t.Errorf("FindFile(%q, %q) = %q, %v; want %q", c.target, c.from, got, err, c.want)
		}
	}
	for _, target := range []string{"saknas.png", "x.png", "borta.png", "../Projekt/skiss.png", ""} {
		if got, err := v.FindFile(target, "Projekt/Plan.md"); !errors.Is(err, ErrNotFound) {
			t.Errorf("FindFile(%q) = %q, %v; want not found", target, got, err)
		}
	}
	if !v.HasFile("Projekt/skiss.png") || v.HasFile(".nota/x.png") || v.HasFile("Projekt") || v.HasFile("../x") {
		t.Error("HasFile")
	}
}

func TestFileLink(t *testing.T) {
	for _, c := range []struct{ from, to, want string }{
		{"Plan.md", "Attachments/a.pdf", "[a.pdf](Attachments/a.pdf)"},
		{"Projekt/Nota/Plan.md", "Attachments/Kontrakt 2.pdf", "[Kontrakt 2.pdf](../../Attachments/Kontrakt%202.pdf)"},
		{"Projekt/Plan.md", "Attachments/Avtal (slutlig).docx", "[Avtal (slutlig).docx](../Attachments/Avtal%20%28slutlig%29.docx)"},
		{"Plan.md", "Attachments/a [1].zip", "[a \\[1\\].zip](Attachments/a%20%5B1%5D.zip)"},
		{"Attachments/Om.md", "Attachments/Möte.png", "![](M%C3%B6te.png)"},
		{"Plan.md", "Attachments/x+y&z.pdf", "[x+y&z.pdf](Attachments/x%2By%26z.pdf)"},
	} {
		if got := FileLink(c.from, c.to); got != c.want {
			t.Errorf("FileLink(%q, %q) = %q, want %q", c.from, c.to, got, c.want)
		}
	}
}
