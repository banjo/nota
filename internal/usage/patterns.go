package usage

import (
	"fmt"
	"slices"
	"time"
)

// SessionIdle splits calls of one agent into sessions: a gap longer than
// this starts a new one.
const SessionIdle = 30 * time.Minute

// PatternGroup is every hit of one pattern.
type PatternGroup struct {
	Kind        string       `json:"kind"`
	Description string       `json:"description"`
	Count       int          `json:"count"`
	Examples    []PatternHit `json:"examples"`
}

// PatternHit is one occurrence: the calls that make it up.
type PatternHit struct {
	Session string    `json:"session"`
	Agent   string    `json:"agent,omitempty"`
	At      time.Time `json:"at"`
	Calls   []string  `json:"calls"`
}

// Pattern kinds.
const (
	PatternHelpThenError  = "help_then_error"
	PatternRepeated       = "repeated"
	PatternAmbiguousRetry = "ambiguous_retry"
	PatternReadNoWrite    = "read_no_write"
)

var patternText = map[string]string{
	PatternHelpThenError:  "--help or a usage error, then an error in the same session",
	PatternRepeated:       "the same command 3 or more times in a row",
	PatternAmbiguousRetry: "an ambiguous note reference, then the same command again",
	PatternReadNoWrite:    "a CLI session that read a note and made no Nota write (likely a raw file edit)",
}

// maxExamples is how many hits of a pattern are shown (the latest).
const maxExamples = 3

// Session is a run of calls by one agent.
type Session struct {
	ID    string
	Calls []Event
}

// Sessions groups calls (oldest first) into sessions: by their session id
// when they have one, else by surface, agent and vault; a gap longer
// than SessionIdle starts a new session either way.
func Sessions(calls []Event) []Session {
	type open struct {
		idx  int
		last time.Time
	}
	var out []Session
	cur := map[string]*open{}
	n := map[string]int{}
	for _, e := range calls {
		key := e.Session
		if key == "" {
			key = e.Surface + "|" + e.Agent + "|" + e.Vault
		}
		o := cur[key]
		if o == nil || e.TS.Sub(o.last) > SessionIdle {
			n[key]++
			id := e.Session
			if id == "" {
				id = Hash(key)[:8]
			}
			if n[key] > 1 {
				id = fmt.Sprintf("%s.%d", id, n[key])
			}
			out = append(out, Session{ID: id})
			o = &open{idx: len(out) - 1}
			cur[key] = o
		}
		o.last = e.TS
		out[o.idx].Calls = append(out[o.idx].Calls, e)
	}
	return out
}

// Patterns finds the sequences that point at a problem with the CLI, the
// tools or the guide.
func Patterns(sessions []Session) []PatternGroup {
	hits := map[string][]PatternHit{}
	add := func(kind string, s Session, es ...Event) {
		h := PatternHit{Session: s.ID, Agent: es[0].Agent, At: es[0].TS.UTC()}
		for _, e := range es {
			h.Calls = append(h.Calls, describe(e))
		}
		hits[kind] = append(hits[kind], h)
	}
	for _, s := range sessions {
		cs := s.Calls
		for i := 0; i+1 < len(cs); i++ {
			if (isHelp(cs[i]) || cs[i].ErrorKind == "usage") && !cs[i+1].OK {
				add(PatternHelpThenError, s, cs[i], cs[i+1])
			}
			if cs[i].ErrorKind == "ambiguous" && cs[i+1].Cmd == cs[i].Cmd {
				add(PatternAmbiguousRetry, s, cs[i], cs[i+1])
			}
		}
		for i := 0; i < len(cs); {
			j := i
			for j < len(cs) && cs[j].Cmd == cs[i].Cmd && !isHelp(cs[j]) {
				j++
			}
			if j-i >= 3 {
				add(PatternRepeated, s, cs[i:j]...)
			}
			i = max(j, i+1)
		}
		if len(cs) > 0 && cs[0].Surface == SurfaceCLI {
			read, wrote := -1, false
			for i, e := range cs {
				if e.OK && readCmds[e.Cmd] && read < 0 {
					read = i
				}
				if e.OK && writeCmds[e.Cmd] {
					wrote = true
				}
			}
			if read >= 0 && !wrote {
				add(PatternReadNoWrite, s, cs[read])
			}
		}
	}
	out := []PatternGroup{}
	for _, kind := range []string{PatternHelpThenError, PatternRepeated, PatternAmbiguousRetry, PatternReadNoWrite} {
		hs := hits[kind]
		if len(hs) == 0 {
			continue
		}
		g := PatternGroup{Kind: kind, Description: patternText[kind], Count: len(hs)}
		if len(hs) > maxExamples {
			hs = hs[len(hs)-maxExamples:]
		}
		g.Examples = hs
		out = append(out, g)
	}
	return out
}

var readCmds = map[string]bool{"nota cat": true}

var writeCmds = map[string]bool{
	"nota add": true, "nota append": true, "nota edit": true, "nota mv": true, "nota rm": true,
	"nota tag": true, "nota set": true, "nota pin": true, "nota unpin": true, "nota replace": true,
	"nota attach": true, "nota folder add": true, "nota folder rename": true, "nota import": true,
	"nota restore": true, "nota trash restore": true, "nota inbox": true,
}

func isHelp(e Event) bool {
	return e.Cmd == "nota help" || slices.Contains(e.Flags, "help")
}

func describe(e Event) string {
	s := e.Cmd
	if slices.Contains(e.Flags, "help") {
		s += " --help"
	}
	if !e.OK {
		s += " (" + orDash(e.ErrorKind) + ")"
	}
	return s
}
