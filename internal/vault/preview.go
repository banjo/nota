package vault

import (
	"path"
	"strings"
)

// Previews: an embedded file (![](x.pdf), ![[x.pdf]]) of one of these
// types shows inline in a card instead of a chip (docs/markdown.md). The
// table is shared with the editor through testdata/preview-types.json
// (packages/editor/src/previewKind.ts).

// Preview kinds, as PreviewType returns them.
const (
	PreviewPDF   = "pdf"
	PreviewText  = "text"
	PreviewCSV   = "csv"
	PreviewAudio = "audio"
	PreviewVideo = "video"
	PreviewHTML  = "html"
)

var previewTypes = map[string]string{
	".pdf": PreviewPDF,
	".csv": PreviewCSV, ".tsv": PreviewCSV,
	".html": PreviewHTML, ".htm": PreviewHTML,
}

// mediaTypes are the audio and video types served with their real media
// type: Safari plays nothing it gets as application/octet-stream.
var mediaTypes = map[string]string{
	".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav",
	".ogg": "audio/ogg", ".flac": "audio/flac",
	".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
}

// textTypes are plain text and common source code. Notes (.md) are
// never files: they embed as notes.
var textTypes = []string{
	"txt", "log", "json", "jsonl", "yaml", "yml", "toml", "xml", "ini", "conf",
	"cfg", "diff", "patch", "sql", "css", "scss", "js", "mjs", "cjs", "ts", "tsx", "jsx", "go",
	"py", "rb", "rs", "java", "kt", "swift", "c", "h", "cpp", "hpp", "cs", "php", "lua", "sh",
	"zsh", "fish",
}

func init() {
	for _, e := range textTypes {
		previewTypes["."+e] = PreviewText
	}
	for e, t := range mediaTypes {
		previewTypes[e] = strings.Split(t, "/")[0]
	}
}

// PreviewType returns how an embedded file previews by its extension:
// PreviewPDF, PreviewText, PreviewCSV, PreviewAudio, PreviewVideo,
// PreviewHTML, or ""
// for a file that stays a chip.
func PreviewType(name string) string { return previewTypes[strings.ToLower(path.Ext(name))] }

// MediaType returns the media type of an audio or video file Nota plays,
// or "" for any other file.
func MediaType(name string) string { return mediaTypes[strings.ToLower(path.Ext(name))] }
