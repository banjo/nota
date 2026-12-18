package index

import (
	"strings"
)

// folderNoteKey is the path key of the folder note of folder ("A/B" →
// "a/b/b"): a note named like its folder, ignoring case and Unicode
// normalisation, as views.IsFolderNote has it. The vault root has none.
func folderNoteKey(folder string) string {
	if folder == "" {
		return ""
	}
	return pathKey(folder + "/" + folder[strings.LastIndexByte(folder, '/')+1:])
}

// parentFolder is the folder above folder, "" at the top.
func parentFolder(folder string) string {
	if i := strings.LastIndexByte(folder, '/'); i >= 0 {
		return folder[:i]
	}
	return ""
}

// candidates lists the folder-note keys above the note at path, nearest
// first, leaving out the note itself.
func candidates(path, folder string) []string {
	self := pathKey(path)
	var out []string
	for f := folder; f != ""; f = parentFolder(f) {
		if k := folderNoteKey(f); k != self {
			out = append(out, k)
		}
	}
	return out
}

// setParents fills Parent and ParentTitle of every entry with the nearest
// folder note above it, with one lookup per chunk of distinct candidate
// folder notes.
func (ix *Index) setParents(es []Entry) error {
	seen := map[string]bool{}
	var keys []string
	for _, e := range es {
		for _, k := range candidates(e.Path, e.Folder) {
			if !seen[k] {
				seen[k] = true
				keys = append(keys, k)
			}
		}
	}
	if len(keys) == 0 {
		return nil
	}
	type note struct{ path, title string }
	found := map[string]note{}
	const chunk = 500
	for start := 0; start < len(keys); start += chunk {
		part := keys[start:min(len(keys), start+chunk)]
		args := make([]any, len(part))
		for i, k := range part {
			args[i] = k
		}
		rows, err := ix.db.Query(`SELECT path_key, path, title FROM notes WHERE path_key IN (?`+
			strings.Repeat(",?", len(part)-1)+`) ORDER BY path`, args...)
		if err != nil {
			return err
		}
		for rows.Next() {
			var k string
			var n note
			if err := rows.Scan(&k, &n.path, &n.title); err != nil {
				rows.Close()
				return err
			}
			if _, dup := found[k]; !dup { // case-only twins: the first path wins
				found[k] = n
			}
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
	}
	for i := range es {
		for _, k := range candidates(es[i].Path, es[i].Folder) {
			if n, ok := found[k]; ok {
				es[i].Parent, es[i].ParentTitle = n.path, n.title
				break
			}
		}
	}
	return nil
}
