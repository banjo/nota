package main

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/banjo/nota/internal/vault"
)

type shellCalls struct{ opened, revealed []string }

func fakeShell(c *shellCalls) fileShell {
	return fileShell{
		open:   func(p string) error { c.opened = append(c.opened, p); return nil },
		reveal: func(p string) { c.revealed = append(c.revealed, p) },
	}
}

func TestOpenFile(t *testing.T) {
	s, dir, _ := testVault(t, map[string]string{
		"Attachments/Kontrakt.pdf": "%PDF",
		"Attachments/evil.command": "#!/bin/sh",
		"Attachments/tool":         "ELF",
		"Attachments/Möte 1.docx":  "PK",
		".nota/secret.pdf":         "no",
	})
	if err := os.Chmod(filepath.Join(dir, "Attachments", "tool"), 0o755); err != nil {
		t.Fatal(err)
	}
	var c shellCalls
	s.shell = fakeShell(&c)
	abs := func(p string) string { return filepath.Join(dir, filepath.FromSlash(p)) }

	// A document opens in the OS's default app, by its absolute path.
	if r, err := s.OpenFile("Attachments/Kontrakt.pdf", false); err != nil || r.Revealed {
		t.Fatalf("pdf: %+v %v", r, err)
	}
	if len(c.opened) != 1 || c.opened[0] != abs("Attachments/Kontrakt.pdf") || len(c.revealed) != 0 {
		t.Fatalf("pdf calls: %+v", c)
	}
	// NFC names resolve to the file on disk.
	c = shellCalls{}
	if r, err := s.OpenFile("Attachments/Mo\u0308te 1.docx", false); err != nil || r.Revealed || len(c.opened) != 1 {
		t.Fatalf("docx: %+v %v %+v", r, err, c)
	}

	// Executables, by extension or by mode, are only shown in the folder.
	for _, p := range []string{"Attachments/evil.command", "Attachments/tool"} {
		c = shellCalls{}
		r, err := s.OpenFile(p, false)
		if err != nil || !r.Revealed || len(c.opened) != 0 || len(c.revealed) != 1 || c.revealed[0] != abs(p) {
			t.Fatalf("%s: %+v %v %+v", p, r, err, c)
		}
	}
	// Show in folder, asked for.
	c = shellCalls{}
	if r, err := s.OpenFile("Attachments/Kontrakt.pdf", true); err != nil || !r.Revealed || len(c.opened) != 0 || len(c.revealed) != 1 {
		t.Fatalf("reveal: %+v %v %+v", r, err, c)
	}

	// Nothing outside the vault, nothing of Nota's own, nothing missing.
	c = shellCalls{}
	for p, want := range map[string]error{
		"../etc/passwd":      vault.ErrInvalidPath,
		"/etc/passwd":        vault.ErrNotFound, // a vault path, not the OS root
		".nota/secret.pdf":   vault.ErrNotFound,
		"Attachments/no.pdf": vault.ErrNotFound,
		"Attachments":        vault.ErrNotFound,
	} {
		if _, err := s.OpenFile(p, false); !errors.Is(err, want) {
			t.Errorf("OpenFile(%q) = %v, want %v", p, err, want)
		}
	}
	if len(c.opened)+len(c.revealed) != 0 {
		t.Fatalf("shell called: %+v", c)
	}

	if _, err := (&Vault{}).OpenFile("a.pdf", false); !errors.Is(err, ErrNoVault) {
		t.Fatalf("no vault: %v", err)
	}
}
