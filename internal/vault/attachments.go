package vault

import (
	"errors"
	"io/fs"
	"path"
	"strings"
)

// Attachments are the vault's other files that notes show or link:
// images by ![](path) or ![[name]], any other file by [name](path) (or an
// embed, which Nota shows as a file chip). Pasted, dropped and attached
// files all go to one folder (docs/markdown.md); a note links them by
// path, so they can live anywhere else too.

// AttachmentsDir is the folder pasted and dropped files are saved in.
const AttachmentsDir = "Attachments"

// ErrNotImage is returned when an image is asked for (shown or served
// inline) and the file is not an image type Nota shows. Saving an
// attachment accepts any file.
var ErrNotImage = errors.New("not an image Nota can show")

var imageTypes = map[string]string{
	".png":  "image/png",
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".gif":  "image/gif",
	".webp": "image/webp",
	".avif": "image/avif",
	".svg":  "image/svg+xml",
	".bmp":  "image/bmp",
}

// ImageType returns the content type of an image file Nota shows, by its
// extension, or "" for any other file.
func ImageType(name string) string { return imageTypes[strings.ToLower(path.Ext(name))] }

// AttachmentsFolder returns the vault's attachments folder as it is on
// disk: AttachmentsDir, or a folder of another case (Obsidian's
// "attachments") which is the same one. ok is false when there is none
// yet; the name is AttachmentsDir then.
func (v *Vault) AttachmentsFolder() (dir string, ok bool) {
	r, err := v.resolve(AttachmentsDir)
	if err != nil {
		return AttachmentsDir, false
	}
	dir = AttachmentsDir
	if !r.exists {
		if r.collision == "" {
			return AttachmentsDir, false
		}
		dir = r.collision
	}
	st, err := v.fs.Stat(dir)
	if err != nil || !st.IsDir() {
		return AttachmentsDir, false
	}
	return dir, true
}

// executableTypes are extensions the OS would run rather than show.
// Nota never opens them from a note: a vault syncs between devices, so
// a click must not launch a file that arrived from elsewhere.
var executableTypes = map[string]bool{
	".app": true, ".exe": true, ".command": true, ".sh": true, ".bat": true,
	".cmd": true, ".com": true, ".ps1": true, ".vbs": true, ".scr": true,
	".jar": true, ".msi": true, ".dmg": true, ".pkg": true, ".appimage": true,
	".desktop": true, ".lnk": true,
}

// IsExecutable reports whether a file must not be opened directly: its
// extension is one the OS runs, or mode has an executable bit set.
func IsExecutable(name string, mode fs.FileMode) bool {
	if executableTypes[strings.ToLower(path.Ext(name))] {
		return true
	}
	return mode.Perm()&0o111 != 0
}

// SaveAttachment writes any file to AttachmentsDir under its own name,
// or with " 2", " 3" … when that is taken, and returns its vault path.
// Only the base of name is used. Notes (.md) are refused with ErrNotNote:
// they are imported, not attached.
func (v *Vault) SaveAttachment(name string, data []byte) (string, error) {
	slashed := strings.ReplaceAll(name, `\`, "/")
	base := path.Base(slashed)
	if base == "." || base == "/" || strings.HasPrefix(base, ".") || strings.HasSuffix(slashed, "/") {
		return "", &PathError{Op: "attach", Path: name, Err: ErrInvalidPath}
	}
	if IsNote(base) {
		return "", &PathError{Op: "attach", Path: name, Err: ErrNotNote}
	}
	dir, _ := v.AttachmentsFolder()
	p, err := v.FreeName(dir + "/" + base)
	if err != nil {
		return "", err
	}
	p, _, err = v.WriteFile(p, data)
	return p, err
}

// FileLink is the markdown a note at from links the vault file at to
// with, as the app writes it: ![](rel) for an image Nota shows, else
// [name](rel), with rel relative to the note's folder and each segment
// URL-encoded (parentheses too, so any name stays one link).
func FileLink(from, to string) string {
	a := strings.Split(Folder(from), "/")
	if Folder(from) == "" {
		a = nil
	}
	b := strings.Split(to, "/")
	i := 0
	for i < len(a) && i < len(b)-1 && a[i] == b[i] {
		i++
	}
	var parts []string
	for range a[i:] {
		parts = append(parts, "..")
	}
	for _, s := range b[i:] {
		parts = append(parts, encodeSegment(s))
	}
	rel := strings.Join(parts, "/")
	if ImageType(to) != "" {
		return "![](" + rel + ")"
	}
	name := path.Base(to)
	label := strings.NewReplacer(`\`, `\\`, "[", `\[`, "]", `\]`).Replace(name)
	return "[" + label + "](" + rel + ")"
}

// encodeSegment is JavaScript's encodeURIComponent, plus ( and ).
func encodeSegment(s string) string {
	var b strings.Builder
	for _, c := range []byte(s) {
		if c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || strings.IndexByte("-_.!~*'", c) >= 0 {
			b.WriteByte(c)
		} else {
			const hex = "0123456789ABCDEF"
			b.Write([]byte{'%', hex[c>>4], hex[c&15]})
		}
	}
	return b.String()
}

// HasFile reports whether a file a note may show is at exactly rel: it
// exists, and is not ignored or Nota's own.
func (v *Vault) HasFile(rel string) bool {
	c, err := CleanPath(rel)
	if err != nil || c == "" || v.Ignored(c, false) || c == MetaDirName || strings.HasPrefix(c, MetaDirName+"/") {
		return false
	}
	for f := Folder(c); f != ""; f = Folder(f) {
		if v.Ignored(f, true) {
			return false
		}
	}
	r, err := v.resolve(c)
	if err != nil || !r.exists {
		return false
	}
	info, err := v.fs.Stat(r.disk)
	return err == nil && info.Mode().IsRegular()
}

// FindFile resolves an embed's target (![[name]]) from the note at from,
// as Obsidian does: a vault path, then the note's folder, then
// AttachmentsDir, then any file whose path ends in the target, the
// shortest such path first. It fails with ErrNotFound.
func (v *Vault) FindFile(target, from string) (string, error) {
	t := strings.TrimPrefix(strings.ReplaceAll(target, `\`, "/"), "/")
	cands := []string{t}
	if f := Folder(from); f != "" {
		cands = append(cands, f+"/"+t)
	}
	cands = append(cands, AttachmentsDir+"/"+t)
	for _, c := range cands {
		if cp, err := CleanPath(c); err == nil && v.HasFile(cp) {
			return cp, nil
		}
	}
	want, err := CleanPath(t)
	if err != nil || want == "" {
		return "", &PathError{Op: "find", Path: target, Err: ErrNotFound}
	}
	key := foldKey(want)
	best := ""
	_ = v.WalkFiles(func(e Entry) error {
		k := foldKey(e.Path)
		if k != key && !strings.HasSuffix(k, "/"+key) {
			return nil
		}
		if best == "" || len(e.Path) < len(best) || (len(e.Path) == len(best) && e.Path < best) {
			best = e.Path
		}
		return nil
	})
	if best == "" {
		return "", &PathError{Op: "find", Path: target, Err: ErrNotFound}
	}
	return best, nil
}
