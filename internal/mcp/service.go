// Package mcp exposes a vault to AI agents over the Model Context
// Protocol. Service holds the tool logic as plain Go methods; NewServer
// registers them with the official SDK. The server does not know about
// its transport: `nota mcp` serves it over stdio, and `nota serve` can
// hand the same *sdk.Server to the SDK's streamable HTTP handler.
package mcp

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/banjo/nota/internal/edit"
	"github.com/banjo/nota/internal/icons"
	"github.com/banjo/nota/internal/index"
	"github.com/banjo/nota/internal/relink"
	"github.com/banjo/nota/internal/replace"
	"github.com/banjo/nota/internal/vault"
	"github.com/banjo/nota/internal/views"
)

// URIPrefix starts the URI of every note resource: nota://note/<path>,
// with the vault path percent-encoded segment by segment.
const URIPrefix = "nota://note/"

// Service runs the MCP tools against one vault and its index. It is safe
// for concurrent use; calls are serialized.
type Service struct {
	mu sync.Locker
	v  *vault.Vault
	ix *index.Index
	// usage, when set, receives a line per tool call (SetUsage).
	usage *Usage
}

// NewService returns a service for v. ix is the vault's index; Service
// brings it up to date with the files before every call, so edits made
// outside (an editor, sync, the CLI) are seen.
func NewService(v *vault.Vault, ix *index.Index) *Service {
	return &Service{mu: &sync.Mutex{}, v: v, ix: ix}
}

// NewServiceLocked is NewService with calls serialized by mu, a lock the
// caller shares with other writers of the vault (the sync server holds
// it for every change to a vault's working copy).
func NewServiceLocked(v *vault.Vault, ix *index.Index, mu sync.Locker) *Service {
	return &Service{mu: mu, v: v, ix: ix}
}

// Errors the tools return. They reach the client as tool errors.
var (
	ErrAmbiguous = errors.New("ambiguous note reference")
	ErrConflict  = errors.New("note changed since it was read")
)

// errNoMatch is the vault.ErrNotFound of a note reference that matched nothing.
var errNoMatch = fmt.Errorf("%w", vault.ErrNotFound)

// NoteInfo describes a note without its content.
type NoteInfo struct {
	Path       string         `json:"path" jsonschema:"vault-relative path, the note's identity"`
	URI        string         `json:"uri" jsonschema:"resource URI of the note"`
	Folder     string         `json:"folder" jsonschema:"folder of the note, empty for the vault root"`
	Title      string         `json:"title"`
	Tags       []string       `json:"tags" jsonschema:"frontmatter and inline tags"`
	Properties map[string]any `json:"properties" jsonschema:"decoded frontmatter"`
	Created    string         `json:"created,omitempty" jsonschema:"RFC 3339"`
	Updated    string         `json:"updated,omitempty" jsonschema:"RFC 3339"`
	Modified   string         `json:"modified" jsonschema:"file modification time, RFC 3339"`
	Snippet    string         `json:"snippet,omitempty" jsonschema:"matching text, for search results"`
	// Tasks and Parent come from the index (lists and searches).
	Tasks  *index.TaskCount `json:"tasks,omitempty" jsonschema:"checkbox items in the body: open and done; absent when there are none"`
	Parent *index.Parent    `json:"parent,omitempty" jsonschema:"nearest folder note above the note (a note named like its folder)"`
}

// Note is a note with its content.
type Note struct {
	NoteInfo
	Body    string `json:"body" jsonschema:"the markdown after the frontmatter"`
	Content string `json:"content" jsonschema:"the whole file"`
	Hash    string `json:"hash" jsonschema:"hash of the file; pass it to update_note as expected_hash"`
}

// URI returns the resource URI of a vault path.
func URI(p string) string {
	segs := strings.Split(p, "/")
	for i, s := range segs {
		segs[i] = url.PathEscape(s)
	}
	return URIPrefix + strings.Join(segs, "/")
}

// PathFromURI returns the vault path of a note resource URI.
func PathFromURI(uri string) (string, error) {
	rest, ok := strings.CutPrefix(uri, URIPrefix)
	if !ok {
		return "", fmt.Errorf("%w: not a note URI: %s", vault.ErrInvalidPath, uri)
	}
	p, err := url.PathUnescape(rest)
	if err != nil {
		return "", fmt.Errorf("%w: %v", vault.ErrInvalidPath, err)
	}
	return vault.NotePath(p)
}

// Hash is the content hash used for optimistic updates.
func Hash(raw []byte) string {
	h := sha256.Sum256(raw)
	return "sha256:" + hex.EncodeToString(h[:])
}

func timeString(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.Format(time.RFC3339)
}

func info(e index.Entry) NoteInfo {
	tags := e.Tags
	if tags == nil {
		tags = []string{}
	}
	props := e.Props
	if props == nil {
		props = map[string]any{}
	}
	return NoteInfo{
		Path: e.Path, URI: URI(e.Path), Folder: e.Folder, Title: e.Title, Tags: tags, Properties: props,
		Created: timeString(e.Created), Updated: timeString(e.Updated), Modified: timeString(e.Modified),
		Snippet: e.Snippet, Tasks: e.Tasks, Parent: e.Parent,
	}
}

func infos(es []index.Entry) []NoteInfo {
	out := make([]NoteInfo, len(es))
	for i, e := range es {
		out[i] = info(e)
	}
	return out
}

// sync brings the index up to date. The caller holds s.mu.
func (s *Service) sync() error {
	_, err := s.ix.Sync(s.v)
	return err
}

// resolve finds the note a reference points to: an existing path, else an
// exact title or file name, else a unique prefix. The index is in sync.
func (s *Service) resolve(ref string) (string, error) {
	if strings.TrimSpace(ref) == "" {
		return "", fmt.Errorf("%w: give a note path or title", vault.ErrInvalidPath)
	}
	if strings.HasPrefix(ref, URIPrefix) {
		return PathFromURI(ref)
	}
	if p, err := vault.NotePath(ref); err == nil && s.v.Exists(p) {
		return p, nil
	}
	ms, err := s.ix.Lookup(ref)
	if err != nil {
		return "", err
	}
	switch len(ms) {
	case 0:
		return "", fmt.Errorf("no note matches %q: %w", ref, errNoMatch)
	case 1:
		return ms[0], nil
	}
	return "", fmt.Errorf("%w: %q matches %s; use the path", ErrAmbiguous, ref, strings.Join(ms, ", "))
}

// note reads a note with its indexed metadata. The index is in sync.
func (s *Service) note(p string) (Note, error) {
	n, err := s.v.Read(p)
	if err != nil {
		return Note{}, err
	}
	e, err := s.ix.Get(n.Path)
	if err != nil {
		// Ignored notes can be read by path but are not indexed.
		e = index.Entry{Path: n.Path, Folder: n.Folder(), Title: n.Title, Props: n.Props, Modified: n.ModTime, Size: n.Size}
	}
	return Note{NoteInfo: info(e), Body: n.Body, Content: string(n.Raw), Hash: Hash(n.Raw)}, nil
}

// SearchInput are the arguments of search_notes.
type SearchInput struct {
	Query  string `json:"query" jsonschema:"words to find; all must occur (the last as a prefix). \"quoted phrase\" matches exactly, -word excludes, OR between words means either"`
	Folder string `json:"folder,omitempty" jsonschema:"only notes in this folder and its subfolders"`
	Tag    string `json:"tag,omitempty" jsonschema:"only notes with this tag (nested tags included)"`
	Limit  int    `json:"limit,omitempty" jsonschema:"maximum number of results (default 20)"`
}

// NotesOutput is a list of notes.
type NotesOutput struct {
	Notes []NoteInfo `json:"notes"`
	Count int        `json:"count"`
}

// Search runs a full-text search.
func (s *Service) Search(in SearchInput) (NotesOutput, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.sync(); err != nil {
		return NotesOutput{}, err
	}
	q := index.Query{Tag: in.Tag, Limit: in.Limit}
	if q.Limit <= 0 {
		q.Limit = 20
	}
	if in.Folder != "" {
		f, err := vault.CleanPath(in.Folder)
		if err != nil {
			return NotesOutput{}, err
		}
		q.Folder = f
	}
	es, err := s.ix.Search(in.Query, q)
	if err != nil {
		return NotesOutput{}, err
	}
	return NotesOutput{Notes: infos(es), Count: len(es)}, nil
}

// NoteInput names one note.
type NoteInput struct {
	Note string `json:"note" jsonschema:"the note: a vault path (Projekt/Plan.md; .md optional), a title, a unique prefix or a nota://note/ URI"`
}

// Read returns a note with its content.
func (s *Service) Read(in NoteInput) (Note, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.sync(); err != nil {
		return Note{}, err
	}
	p, err := s.resolve(in.Note)
	if err != nil {
		return Note{}, err
	}
	return s.note(p)
}

// ReadPath reads a note by exact vault path, for resources.
func (s *Service) ReadPath(p string) (Note, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.sync(); err != nil {
		return Note{}, err
	}
	return s.note(p)
}

// ListInput are the arguments of list_notes.
type ListInput struct {
	Folder string   `json:"folder,omitempty" jsonschema:"only notes in this folder and its subfolders"`
	Tag    string   `json:"tag,omitempty" jsonschema:"only notes with this tag (nested tags included)"`
	Where  []string `json:"where,omitempty" jsonschema:"frontmatter conditions, each key=value or key!=value (case-insensitive; list items match)"`
	View   string   `json:"view,omitempty" jsonschema:"start from a saved view (see list_views); the other filters narrow it"`
	Pinned bool     `json:"pinned,omitempty" jsonschema:"only the pinned notes (frontmatter pinned: a number for the place, or true), in pinned order unless sort is given"`
	Sort   string   `json:"sort,omitempty" jsonschema:"path, title, created, updated, modified or pinned, optionally followed by asc or desc"`
	Limit  int      `json:"limit,omitempty" jsonschema:"maximum number of notes (default 100)"`
}

// List lists notes by folder, tag, properties or view.
func (s *Service) List(in ListInput) (NotesOutput, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.sync(); err != nil {
		return NotesOutput{}, err
	}
	var q index.Query
	if in.View != "" {
		vs, err := views.Load(s.v)
		if err != nil {
			return NotesOutput{}, err
		}
		vw, ok := views.Find(vs, in.View)
		if !ok {
			return NotesOutput{}, fmt.Errorf("no view %q; see list_views: %w", in.View, vault.ErrNotFound)
		}
		if q, err = vw.Query(); err != nil {
			return NotesOutput{}, err
		}
	}
	if in.Folder != "" {
		f, err := vault.CleanPath(in.Folder)
		if err != nil {
			return NotesOutput{}, err
		}
		q.Folder = f
	}
	if in.Tag != "" {
		q.Tag = in.Tag
	}
	for _, w := range in.Where {
		c, err := index.ParseCond(w)
		if err != nil {
			return NotesOutput{}, err
		}
		q.Where = append(q.Where, c)
	}
	if in.Pinned {
		q.Pinned = true
		if in.Sort == "" {
			q.Sort = index.Sort{Field: "pinned"}
		}
	}
	if in.Sort != "" || q.Sort.Field == "" {
		srt, err := index.ParseSort(firstNonEmpty(in.Sort, "path"))
		if err != nil {
			return NotesOutput{}, err
		}
		q.Sort = srt
	}
	if in.Limit > 0 {
		q.Limit = in.Limit
	} else if q.Limit == 0 {
		q.Limit = 100
	}
	es, err := s.ix.Query(q)
	if err != nil {
		return NotesOutput{}, err
	}
	return NotesOutput{Notes: infos(es), Count: len(es)}, nil
}

// CreateInput are the arguments of create_note.
type CreateInput struct {
	Title      string         `json:"title,omitempty" jsonschema:"title; written as a '# Title' heading and used as the file name. Without it the first line of body is the title"`
	Body       string         `json:"body,omitempty" jsonschema:"markdown content"`
	Folder     string         `json:"folder,omitempty" jsonschema:"folder for the note; default the inbox, '/' for the vault root"`
	Tags       []string       `json:"tags,omitempty" jsonschema:"tags for the frontmatter, without #"`
	Properties map[string]any `json:"properties,omitempty" jsonschema:"extra frontmatter keys"`
}

// Create makes a new note and returns it. Hooks may have moved or edited
// it by the time it is returned; the result shows where it ended up.
func (s *Service) Create(in CreateInput) (Note, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	title := strings.TrimSpace(in.Title)
	text := in.Body
	if title != "" {
		text = "# " + title + "\n"
		if in.Body != "" {
			text += "\n" + in.Body
		}
	}
	if strings.TrimSpace(text) == "" {
		return Note{}, fmt.Errorf("%w: give a title or a body", vault.ErrInvalidPath)
	}
	folder := s.v.Inbox()
	if in.Folder != "" {
		folder = in.Folder
	}
	content, err := edit.New(text, in.Tags, in.Properties, s.v.Now())
	if err != nil {
		return Note{}, err
	}
	where, stop := s.v.Bus().Follow()
	defer stop()
	n, err := s.v.Create(folder, content)
	if err != nil {
		return Note{}, err
	}
	p := where(n.Path)
	if err := s.sync(); err != nil {
		return Note{}, err
	}
	return s.note(p)
}

// AppendInput are the arguments of append_to_note.
type AppendInput struct {
	Note string `json:"note" jsonschema:"the note: a path, title, unique prefix or nota://note/ URI"`
	Text string `json:"text" jsonschema:"markdown to add at the end, on a line of its own; start with an empty line for a new paragraph"`
}

// Append adds text to the end of a note.
func (s *Service) Append(in AppendInput) (Note, error) {
	return s.modify(in.Note, "", func(raw []byte) ([]byte, error) {
		if in.Text == "" {
			return nil, fmt.Errorf("%w: text is empty", vault.ErrInvalidPath)
		}
		return edit.Append(raw, in.Text), nil
	})
}

// UpdateInput are the arguments of update_note.
type UpdateInput struct {
	Note         string `json:"note" jsonschema:"the note: a path, title, unique prefix or nota://note/ URI"`
	Body         string `json:"body" jsonschema:"the new markdown body; the frontmatter is kept"`
	ExpectedHash string `json:"expected_hash,omitempty" jsonschema:"hash from read_note; when given, the update fails if the note changed since"`
}

// Update replaces the body of a note, keeping its frontmatter.
func (s *Service) Update(in UpdateInput) (Note, error) {
	return s.modify(in.Note, in.ExpectedHash, func(raw []byte) ([]byte, error) {
		return edit.ReplaceBody(raw, in.Body), nil
	})
}

// FrontmatterInput are the arguments of update_frontmatter.
type FrontmatterInput struct {
	Note  string         `json:"note" jsonschema:"the note: a path, title, unique prefix or nota://note/ URI"`
	Set   map[string]any `json:"set,omitempty" jsonschema:"keys to set, with JSON values (strings, numbers, booleans, lists, objects)"`
	Unset []string       `json:"unset,omitempty" jsonschema:"keys to remove"`
}

// Frontmatter sets and removes frontmatter keys. Only those keys' lines
// (and updated) change.
func (s *Service) Frontmatter(in FrontmatterInput) (Note, error) {
	return s.modify(in.Note, "", func(raw []byte) ([]byte, error) {
		if len(in.Set) == 0 && len(in.Unset) == 0 {
			return nil, fmt.Errorf("%w: nothing to set or unset", vault.ErrInvalidPath)
		}
		return edit.Props(raw, in.Set, in.Unset)
	})
}

// modify applies fn to a note's content and saves the result.
func (s *Service) modify(ref, expected string, fn func([]byte) ([]byte, error)) (Note, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.sync(); err != nil {
		return Note{}, err
	}
	p, err := s.resolve(ref)
	if err != nil {
		return Note{}, err
	}
	n, err := s.v.Read(p)
	if err != nil {
		return Note{}, err
	}
	if expected != "" && expected != Hash(n.Raw) {
		return Note{}, fmt.Errorf("%w: %s has hash %s, not %s; read it again", ErrConflict, p, Hash(n.Raw), expected)
	}
	out, err := fn(n.Raw)
	if err != nil {
		return Note{}, err
	}
	if _, _, err := s.v.Save(p, out); err != nil {
		return Note{}, err
	}
	if err := s.sync(); err != nil {
		return Note{}, err
	}
	return s.note(p)
}

// MoveInput are the arguments of move_note.
type MoveInput struct {
	Note   string `json:"note" jsonschema:"the note: a path, title, unique prefix or nota://note/ URI"`
	Folder string `json:"folder" jsonschema:"target folder, created when missing; '/' for the vault root"`
}

// MoveOutput is the result of move_note.
type MoveOutput struct {
	From  string        `json:"from"`
	Path  string        `json:"path"`
	URI   string        `json:"uri"`
	Links relink.Result `json:"links" jsonschema:"links in other notes (and the note's own relative links) rewritten to keep pointing at the same notes"`
}

// Move moves a note to another folder, keeping its file name, and
// rewrites the links that would otherwise break.
func (s *Service) Move(in MoveInput) (MoveOutput, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.sync(); err != nil {
		return MoveOutput{}, err
	}
	p, err := s.resolve(in.Note)
	if err != nil {
		return MoveOutput{}, err
	}
	folder, err := vault.CleanPath(in.Folder)
	if err != nil {
		return MoveOutput{}, err
	}
	planned := path.Join(folder, path.Base(p))
	pending, err := relink.Prepare(s.v, s.ix, map[string]string{p: planned})
	if err != nil {
		return MoveOutput{}, err
	}
	where, stop := s.v.Bus().Follow()
	defer stop()
	to, err := s.v.Move(p, folder)
	if err != nil {
		return MoveOutput{}, err
	}
	to = where(to)
	if err := s.sync(); err != nil {
		return MoveOutput{}, err
	}
	links, err := pending.Apply(map[string]string{p: to})
	if err != nil {
		return MoveOutput{}, err
	}
	return MoveOutput{From: p, Path: to, URI: URI(to), Links: links}, nil
}

// ReplaceInput are the arguments of replace_in_notes.
type ReplaceInput struct {
	Find        string `json:"find" jsonschema:"the text to find; a regular expression (RE2) with regex"`
	Replace     string `json:"replace" jsonschema:"what to put instead; with regex, $1 and ${name} are the groups"`
	Regex       bool   `json:"regex,omitempty" jsonschema:"read find as a regular expression"`
	Case        bool   `json:"case,omitempty" jsonschema:"match case; by default case is ignored"`
	Word        bool   `json:"word,omitempty" jsonschema:"match whole words only"`
	IncludeCode bool   `json:"include_code,omitempty" jsonschema:"also replace in code blocks and inline code, which are skipped by default"`
	Folder      string `json:"folder,omitempty" jsonschema:"only notes in this folder and its subfolders"`
	Tag         string `json:"tag,omitempty" jsonschema:"only notes with this tag (nested tags included)"`
	DryRun      *bool  `json:"dry_run,omitempty" jsonschema:"list the matches without writing; true unless set to false"`
}

// ReplaceOutput is the result of replace_in_notes.
type ReplaceOutput struct {
	DryRun bool `json:"dry_run"`
	// Notes are the notes with matches; on a dry run each lists them.
	Notes []ReplaceNote `json:"notes"`
	// Count is how many matches there are (dry run) or were replaced.
	Count int `json:"count"`
	// Truncated says the listed matches stop short of Count.
	Truncated bool `json:"truncated,omitempty"`
}

// ReplaceNote is one note in a ReplaceOutput.
type ReplaceNote struct {
	Path    string          `json:"path"`
	Count   int             `json:"count"`
	Matches []replace.Match `json:"matches,omitempty"`
}

const maxListedMatches = 200

// Replace finds text in note bodies (never frontmatter, code skipped
// unless asked) and, when dry_run is false, replaces it.
func (s *Service) Replace(in ReplaceInput) (ReplaceOutput, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.sync(); err != nil {
		return ReplaceOutput{}, err
	}
	r, err := replace.New(replace.Options{Find: in.Find, Replace: in.Replace, Regex: in.Regex, Case: in.Case, Word: in.Word, Code: in.IncludeCode})
	if err != nil {
		return ReplaceOutput{}, err
	}
	q := index.Query{Tag: in.Tag, Sort: index.Sort{Field: "path"}}
	if in.Folder != "" {
		if q.Folder, err = vault.CleanPath(in.Folder); err != nil {
			return ReplaceOutput{}, err
		}
	}
	notes, err := replace.Find(s.v, s.ix, r, q)
	if err != nil {
		return ReplaceOutput{}, err
	}
	out := ReplaceOutput{DryRun: in.DryRun == nil || *in.DryRun, Notes: []ReplaceNote{}}
	if out.DryRun {
		listed := 0
		for _, n := range notes {
			ms := n.Matches
			if room := maxListedMatches - listed; len(ms) > room {
				ms, out.Truncated = ms[:room], true
			}
			listed += len(ms)
			out.Notes = append(out.Notes, ReplaceNote{Path: n.Path, Count: len(n.Matches), Matches: ms})
			out.Count += len(n.Matches)
		}
		return out, nil
	}
	picks := make([]replace.Pick, len(notes))
	for i, n := range notes {
		picks[i] = replace.Pick{Path: n.Path, Hash: n.Hash}
	}
	res, err := replace.ApplyNotes(s.v, r, picks)
	if err != nil {
		return ReplaceOutput{}, err
	}
	if len(res.Stale) > 0 {
		return ReplaceOutput{}, fmt.Errorf("changed while replacing, left alone: %s", strings.Join(res.Stale, ", "))
	}
	if err := s.sync(); err != nil {
		return ReplaceOutput{}, err
	}
	for _, c := range res.Notes {
		out.Notes = append(out.Notes, ReplaceNote{Path: c.Path, Count: c.Count})
	}
	out.Count = res.Count
	return out, nil
}

// TrashOutput is the result of list_trash.
type TrashOutput struct {
	Items []vault.TrashItem `json:"items" jsonschema:"what's in the vault's .trash/, most recently deleted first: path is where it is in the trash, from where it was deleted from"`
}

// Trash lists the deleted notes.
func (s *Service) Trash() (TrashOutput, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	items, err := s.v.Trash()
	if err != nil {
		return TrashOutput{}, err
	}
	if items == nil {
		items = []vault.TrashItem{}
	}
	return TrashOutput{Items: items}, nil
}

// RestoreInput are the arguments of restore_note.
type RestoreInput struct {
	Note   string `json:"note" jsonschema:"the deleted note: its path in the trash from list_trash, or the path it was deleted from (the newest delete)"`
	Folder string `json:"folder,omitempty" jsonschema:"restore into this folder instead of where it was deleted from; '/' for the vault root"`
}

// RestoreOutput is the result of restore_note.
type RestoreOutput struct {
	Path string `json:"path"`
	URI  string `json:"uri"`
}

// Restore moves a deleted note out of the trash.
func (s *Service) Restore(in RestoreInput) (RestoreOutput, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	it, err := s.v.FindTrash(in.Note)
	if err != nil {
		return RestoreOutput{}, err
	}
	to := ""
	if in.Folder != "" {
		folder, err := vault.CleanPath(in.Folder)
		if err != nil {
			return RestoreOutput{}, err
		}
		to = path.Join(folder, path.Base(it.From))
	}
	where, stop := s.v.Bus().Follow()
	defer stop()
	p, err := s.v.RestoreTrash(it.Path, to)
	if err != nil {
		return RestoreOutput{}, err
	}
	p = where(p)
	if err := s.sync(); err != nil {
		return RestoreOutput{}, err
	}
	return RestoreOutput{Path: p, URI: URI(p)}, nil
}

// maxAttachment is the most a file may be: the sync server's default
// (NOTA_SERVER_MAX_FILE_SIZE) and the app's cap.
const maxAttachment = 100 << 20

// AttachInput are the arguments of attach_file.
type AttachInput struct {
	Name          string `json:"name" jsonschema:"the file name, with its extension, e.g. Kontrakt.pdf; only the base is used"`
	ContentBase64 string `json:"content_base64" jsonschema:"the file's bytes, base64 (standard encoding); up to 100 MB"`
	Note          string `json:"note,omitempty" jsonschema:"also link the file at the end of this note: a path, title, unique prefix or nota://note/ URI"`
}

// AttachOutput is the result of attach_file.
type AttachOutput struct {
	Path string `json:"path" jsonschema:"where the file was saved, e.g. Attachments/Kontrakt 2.pdf"`
	Link string `json:"link,omitempty" jsonschema:"the markdown that links it from the note"`
	Note string `json:"note,omitempty" jsonschema:"the note the link was appended to"`
}

// AttachFile saves a file of any type but a note to the attachments
// folder and, with a note, links it at the end of that note.
func (s *Service) AttachFile(in AttachInput) (AttachOutput, error) {
	if strings.TrimSpace(in.Name) == "" {
		return AttachOutput{}, fmt.Errorf("%w: give the file's name", vault.ErrInvalidPath)
	}
	if base64.StdEncoding.DecodedLen(len(in.ContentBase64)) > maxAttachment+3 {
		return AttachOutput{}, fmt.Errorf("%s is larger than 100 MB", in.Name)
	}
	data, err := base64.StdEncoding.DecodeString(strings.TrimSpace(in.ContentBase64))
	if err != nil {
		return AttachOutput{}, fmt.Errorf("content_base64 is not valid base64: %w", err)
	}
	if len(data) > maxAttachment {
		return AttachOutput{}, fmt.Errorf("%s is larger than 100 MB", in.Name)
	}
	if vault.IsNote(in.Name) {
		return AttachOutput{}, fmt.Errorf("%s is a note: use create_note", in.Name)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	target := ""
	if in.Note != "" {
		if err := s.sync(); err != nil {
			return AttachOutput{}, err
		}
		if target, err = s.resolve(in.Note); err != nil {
			return AttachOutput{}, err
		}
	}
	p, err := s.v.SaveAttachment(in.Name, data)
	if err != nil {
		return AttachOutput{}, err
	}
	out := AttachOutput{Path: p, Link: vault.FileLink(target, p)}
	if target == "" {
		return out, nil
	}
	n, err := s.v.Read(target)
	if err != nil {
		return AttachOutput{}, err
	}
	if _, _, err := s.v.Save(target, edit.Append(n.Raw, out.Link)); err != nil {
		return AttachOutput{}, err
	}
	out.Note = target
	return out, s.sync()
}

// FolderInput are the arguments of create_folder.
type FolderInput struct {
	Path string `json:"path" jsonschema:"vault-relative folder path; a/b makes a and b. Fails if it exists"`
}

// FolderOutput is the result of create_folder.
type FolderOutput struct {
	Path string `json:"path" jsonschema:"the folder as created"`
}

// CreateFolder makes an empty folder. Empty folders stay local until a
// note lands in them.
func (s *Service) CreateFolder(in FolderInput) (FolderOutput, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, err := s.v.Mkdir(in.Path)
	if err != nil {
		return FolderOutput{}, err
	}
	return FolderOutput{Path: p}, nil
}

// FoldersOutput is the result of list_folders.
type FoldersOutput struct {
	Folders []index.FolderInfo `json:"folders" jsonschema:"every folder, empty ones too, with the number of notes in it (subfolders included)"`
}

// Folders lists every folder with its note count.
func (s *Service) Folders() (FoldersOutput, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.sync(); err != nil {
		return FoldersOutput{}, err
	}
	fs, err := s.ix.Folders(s.v)
	if err != nil {
		return FoldersOutput{}, err
	}
	return FoldersOutput{Folders: fs}, nil
}

// FolderIconInput are the arguments of set_folder_icon.
type FolderIconInput struct {
	Path  string `json:"path" jsonschema:"vault-relative folder path"`
	Icon  string `json:"icon,omitempty" jsonschema:"an icon id from search_icons (lucide:briefcase, tabler:home, simple-icons:github) or an emoji; empty keeps the folder's own icon"`
	Color string `json:"color,omitempty" jsonschema:"accent, red, orange, yellow, green, blue, purple, pink or gray; empty is the text's colour"`
}

// FolderIconOutput is the result of set_folder_icon.
type FolderIconOutput struct {
	Path  string `json:"path"`
	Icon  string `json:"icon,omitempty"`
	Color string `json:"color,omitempty"`
}

// SetFolderIcon gives a folder an icon and a colour; both empty take
// them away.
func (s *Service) SetFolderIcon(in FolderIconInput) (FolderIconOutput, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, err := s.v.SetFolderIcon(in.Path, vault.FolderIcon{Icon: in.Icon, Color: in.Color})
	if err != nil {
		return FolderIconOutput{}, err
	}
	all, err := s.v.FolderIcons()
	if err != nil {
		return FolderIconOutput{}, err
	}
	return FolderIconOutput{Path: p, Icon: all[p].Icon, Color: all[p].Color}, nil
}

// IconsInput are the arguments of search_icons.
type IconsInput struct {
	Query string `json:"query,omitempty" jsonschema:"words the icon's name has, e.g. house or arrow down; empty lists common icons"`
	Set   string `json:"set,omitempty" jsonschema:"lucide, tabler, emoji or simple-icons (brand logos); empty searches all"`
	Limit int    `json:"limit,omitempty" jsonschema:"at most this many; default 40"`
}

// IconsOutput is the result of search_icons.
type IconsOutput struct {
	Icons []IconInfo `json:"icons"`
}

// IconInfo is one icon search_icons found.
type IconInfo struct {
	ID   string `json:"id" jsonschema:"what set_folder_icon and a view's icon: take"`
	Set  string `json:"set"`
	Name string `json:"name"`
}

// SearchIcons finds icons by name.
func (s *Service) SearchIcons(in IconsInput) (IconsOutput, error) {
	if in.Limit <= 0 {
		in.Limit = 40
	}
	found, err := icons.Search(in.Query, in.Set, min(in.Limit, 200))
	if err != nil {
		return IconsOutput{}, err
	}
	out := IconsOutput{Icons: make([]IconInfo, len(found))}
	for i, ic := range found {
		out.Icons[i] = IconInfo{ID: ic.ID, Set: ic.Set, Name: ic.Name}
	}
	return out, nil
}

// TagsOutput is the result of list_tags.
type TagsOutput struct {
	Tags []index.TagCount `json:"tags"`
}

// Tags lists every tag with its note count.
func (s *Service) Tags() (TagsOutput, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.sync(); err != nil {
		return TagsOutput{}, err
	}
	ts, err := s.ix.Tags()
	if err != nil {
		return TagsOutput{}, err
	}
	return TagsOutput{Tags: ts}, nil
}

// View is a saved view with its note count.
type View struct {
	ID     string         `json:"id" jsonschema:"pass as view to list_notes"`
	Name   string         `json:"name"`
	Where  map[string]any `json:"where,omitempty"`
	Tag    string         `json:"tag,omitempty"`
	Folder string         `json:"folder,omitempty"`
	Sort   string         `json:"sort,omitempty"`
	// Board keys (layout: board): see `nota board` for the grouped columns.
	Layout  string         `json:"layout,omitempty" jsonschema:"list (default) or board"`
	GroupBy string         `json:"group_by,omitempty" jsonschema:"for a board: the frontmatter key its columns are values of; moving a card = setting this key"`
	Columns []views.Column `json:"columns,omitempty" jsonschema:"for a board: its columns in order (value and optional label); omitted = the values found"`
	Hidden  []string       `json:"hidden,omitempty" jsonschema:"for a board: values never shown (none = notes without the key)"`
	Card    []string       `json:"card,omitempty" jsonschema:"for a board: what a card shows"`
	Count   int            `json:"count"`
	// Warnings are problems that did not stop the view loading (unknown keys).
	Warnings []string `json:"warnings,omitempty"`
}

// ViewsOutput is the result of list_views.
type ViewsOutput struct {
	Views []View `json:"views"`
}

// Views lists the saved views in .nota/views/.
func (s *Service) Views() (ViewsOutput, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.sync(); err != nil {
		return ViewsOutput{}, err
	}
	vs, err := views.Load(s.v)
	if err != nil {
		return ViewsOutput{}, err
	}
	out := ViewsOutput{Views: []View{}}
	for _, vw := range vs {
		es, err := views.Eval(s.ix, vw)
		if err != nil {
			return ViewsOutput{}, err
		}
		out.Views = append(out.Views, View{ID: vw.ID, Name: vw.Name, Where: vw.Where, Tag: vw.Tag, Folder: vw.Folder, Sort: vw.Sort, Count: len(es),
			Layout: vw.Layout, GroupBy: vw.GroupBy, Columns: vw.Columns, Hidden: vw.Hidden, Card: vw.Card,
			Warnings: vw.Warnings})
	}
	return out, nil
}

// BacklinksOutput is the result of get_backlinks.
type BacklinksOutput struct {
	Note      string       `json:"note"`
	Backlinks []index.Link `json:"backlinks"`
}

// Backlinks lists the notes linking to a note.
func (s *Service) Backlinks(in NoteInput) (BacklinksOutput, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.sync(); err != nil {
		return BacklinksOutput{}, err
	}
	p, err := s.resolve(in.Note)
	if err != nil {
		return BacklinksOutput{}, err
	}
	ls, err := s.ix.Backlinks(p)
	if errors.Is(err, vault.ErrNotFound) {
		ls, err = nil, nil // an ignored note has no indexed links
	}
	if err != nil {
		return BacklinksOutput{}, err
	}
	if ls == nil {
		ls = []index.Link{}
	}
	return BacklinksOutput{Note: p, Backlinks: ls}, nil
}

func firstNonEmpty(ss ...string) string {
	for _, s := range ss {
		if s != "" {
			return s
		}
	}
	return ""
}
