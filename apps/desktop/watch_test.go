package main

import (
	"slices"
	"testing"

	"github.com/egoist/mygo"
)

func TestWatchReportsAttachments(t *testing.T) {
	s, _, changed := testVault(t, map[string]string{
		"Plan.md":               "# Plan\n",
		"Attachments/a.pdf":     "%PDF",
		"Attachments/sub/b.zip": "PK",
		"Projekt/skiss.png":     "PNG",
		"Projekt/page.html":     "<script>",
		"Projekt/rapport.pdf":   "%PDF",
		"Attachments/Notes.md":  "# Notes\n",
		"Attachments/.DS_Store": "x",
	})
	// Any file synced into the attachments folder (the Attachments page
	// lists it), and images anywhere (notes show them); not other files.
	s.applyFileEvents([]mygo.FileEvent{
		{Op: mygo.FileCreate, Path: "Attachments/a.pdf"},
		{Op: mygo.FileWrite, Path: "Attachments/sub/b.zip"},
		{Op: mygo.FileWrite, Path: "Projekt/skiss.png"},
		{Op: mygo.FileWrite, Path: "Projekt/page.html"},
		{Op: mygo.FileWrite, Path: "Projekt/rapport.pdf"},
		{Op: mygo.FileWrite, Path: "Attachments/.DS_Store"},
	})
	got := changed()
	slices.Sort(got)
	if want := []string{"Attachments/a.pdf", "Attachments/sub/b.zip", "Projekt/skiss.png"}; !slices.Equal(got, want) {
		t.Fatalf("changed = %v, want %v", got, want)
	}
	// A file removed from the folder is news too.
	s.applyFileEvents([]mygo.FileEvent{{Op: mygo.FileRemove, Path: "Attachments/gone.docx"}})
	if got := changed(); !slices.Equal(got, []string{"Attachments/gone.docx"}) {
		t.Fatalf("removed: %v", got)
	}
}
