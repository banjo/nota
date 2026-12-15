package usage

import (
	"fmt"
	"io"
	"math"
	"slices"
	"sort"
	"strings"
	"time"
)

// Report is what `nota usage` prints.
type Report struct {
	Since    time.Time `json:"since"`
	Calls    int       `json:"calls"`
	Sessions int       `json:"sessions"`

	Surfaces []Count    `json:"surfaces"`
	Agents   []Count    `json:"agents"`
	Commands []CmdStat  `json:"commands"`
	Errors   []ErrorRow `json:"errors"`

	Searches           int `json:"searches"`
	ZeroResultSearches int `json:"zero_result_searches"`

	MedianMS float64 `json:"median_ms"`
	P95MS    float64 `json:"p95_ms"`

	WithIntent     int     `json:"with_intent"`
	IntentCoverage float64 `json:"intent_coverage"`

	Patterns []PatternGroup `json:"patterns"`
	// Feedback is the latest feedback, newest first.
	Feedback []Event `json:"feedback"`
}

// Count is a name with a number.
type Count struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

// CmdStat sums up one command or tool.
type CmdStat struct {
	Cmd       string  `json:"cmd"`
	Calls     int     `json:"calls"`
	Errors    int     `json:"errors"`
	ErrorRate float64 `json:"error_rate"`
	MedianMS  float64 `json:"median_ms"`
	P95MS     float64 `json:"p95_ms"`
}

// ErrorRow counts the errors of one kind from one command.
type ErrorRow struct {
	Cmd   string `json:"cmd"`
	Kind  string `json:"kind"`
	Count int    `json:"count"`
}

// maxFeedback is how much feedback the report shows.
const maxFeedback = 5

// Summarize builds the report for events (from Read).
func Summarize(events []Event, since time.Time) Report {
	r := Report{Since: since.UTC(), Surfaces: []Count{}, Agents: []Count{}, Commands: []CmdStat{},
		Errors: []ErrorRow{}, Patterns: []PatternGroup{}, Feedback: []Event{}}
	var calls []Event
	for _, e := range events {
		switch e.Type {
		case TypeFeedback:
			r.Feedback = append(r.Feedback, e)
		case "":
			calls = append(calls, e)
		}
	}
	slices.Reverse(r.Feedback)
	if len(r.Feedback) > maxFeedback {
		r.Feedback = r.Feedback[:maxFeedback]
	}
	r.Calls = len(calls)
	surf, agents := map[string]int{}, map[string]int{}
	byCmd := map[string][]float64{}
	errsByCmd := map[string]int{}
	errs := map[[2]string]int{}
	var all []float64
	for _, e := range calls {
		surf[e.Surface]++
		agents[orDash(e.Agent)]++
		byCmd[e.Cmd] = append(byCmd[e.Cmd], e.DurationMS)
		all = append(all, e.DurationMS)
		if !e.OK {
			errsByCmd[e.Cmd]++
			errs[[2]string{e.Cmd, orDash(e.ErrorKind)}]++
		}
		if strings.TrimSpace(e.Intent) != "" {
			r.WithIntent++
		}
		if isSearch(e.Cmd) && e.OK {
			r.Searches++
			if e.Results != nil && *e.Results == 0 {
				r.ZeroResultSearches++
			}
		}
	}
	r.Surfaces, r.Agents = counts(surf), counts(agents)
	for cmd, ds := range byCmd {
		st := CmdStat{Cmd: cmd, Calls: len(ds), Errors: errsByCmd[cmd]}
		st.ErrorRate = round(float64(st.Errors) / float64(st.Calls))
		st.MedianMS, st.P95MS = percentile(ds, 50), percentile(ds, 95)
		r.Commands = append(r.Commands, st)
	}
	sort.Slice(r.Commands, func(i, j int) bool {
		a, b := r.Commands[i], r.Commands[j]
		if a.Calls != b.Calls {
			return a.Calls > b.Calls
		}
		return a.Cmd < b.Cmd
	})
	for k, n := range errs {
		r.Errors = append(r.Errors, ErrorRow{Cmd: k[0], Kind: k[1], Count: n})
	}
	sort.Slice(r.Errors, func(i, j int) bool {
		a, b := r.Errors[i], r.Errors[j]
		if a.Count != b.Count {
			return a.Count > b.Count
		}
		if a.Cmd != b.Cmd {
			return a.Cmd < b.Cmd
		}
		return a.Kind < b.Kind
	})
	r.MedianMS, r.P95MS = percentile(all, 50), percentile(all, 95)
	if r.Calls > 0 {
		r.IntentCoverage = round(float64(r.WithIntent) / float64(r.Calls))
	}
	sessions := Sessions(calls)
	r.Sessions = len(sessions)
	r.Patterns = Patterns(sessions)
	return r
}

func isSearch(cmd string) bool { return cmd == "nota search" || cmd == "search_notes" }

func counts(m map[string]int) []Count {
	out := make([]Count, 0, len(m))
	for k, v := range m {
		out = append(out, Count{k, v})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].Name < out[j].Name
	})
	return out
}

// percentile is the nearest-rank percentile of ds.
func percentile(ds []float64, p float64) float64 {
	if len(ds) == 0 {
		return 0
	}
	s := slices.Clone(ds)
	slices.Sort(s)
	i := int(math.Ceil(p/100*float64(len(s)))) - 1
	return s[max(0, min(i, len(s)-1))]
}

func round(f float64) float64 { return math.Round(f*1000) / 1000 }

func orDash(s string) string {
	if s == "" {
		return "-"
	}
	return s
}

// Render writes the report as text. path, when set, is shown as the log.
func Render(w io.Writer, r Report, path string) {
	fmt.Fprintf(w, "Usage since %s: %d calls in %d sessions\n", r.Since.Format("2006-01-02 15:04 UTC"), r.Calls, r.Sessions)
	if path != "" {
		fmt.Fprintf(w, "Log: %s (NOTA_USAGE=off turns it off)\n", path)
	}
	if r.Calls == 0 && len(r.Feedback) == 0 {
		fmt.Fprintln(w, "\nNo calls in this window.")
		return
	}
	if r.Calls > 0 {
		fmt.Fprintf(w, "\nSurfaces: %s\n", joinCounts(r.Surfaces))
		fmt.Fprintf(w, "Agents:   %s\n", joinCounts(r.Agents))
		width := len("Command")
		for _, c := range r.Commands {
			width = max(width, len(c.Cmd))
		}
		fmt.Fprintf(w, "\n%-*s  %5s  %6s  %7s  %7s\n", width, "Command", "calls", "errors", "p50 ms", "p95 ms")
		for _, c := range r.Commands {
			fmt.Fprintf(w, "%-*s  %5d  %6d  %7.1f  %7.1f\n", width, c.Cmd, c.Calls, c.Errors, c.MedianMS, c.P95MS)
		}
		if len(r.Errors) > 0 {
			fmt.Fprintln(w, "\nErrors:")
			for _, e := range r.Errors {
				fmt.Fprintf(w, "  %-*s  %-14s %d\n", width, e.Cmd, e.Kind, e.Count)
			}
		}
		fmt.Fprintf(w, "\nSearches with 0 results: %d of %d\n", r.ZeroResultSearches, r.Searches)
		fmt.Fprintf(w, "Duration: median %.1f ms, p95 %.1f ms\n", r.MedianMS, r.P95MS)
		fmt.Fprintf(w, "Intent: %d of %d calls (%.0f%%)\n", r.WithIntent, r.Calls, r.IntentCoverage*100)
	}
	if len(r.Patterns) > 0 {
		fmt.Fprintln(w, "\nPatterns:")
		for _, g := range r.Patterns {
			fmt.Fprintf(w, "  %s (%d): %s\n", g.Kind, g.Count, g.Description)
			for _, h := range g.Examples {
				fmt.Fprintf(w, "    %s %s %s: %s\n", h.At.Format("2006-01-02 15:04"), h.Session, orDash(h.Agent), strings.Join(h.Calls, " → "))
			}
		}
	}
	if len(r.Feedback) > 0 {
		fmt.Fprintln(w, "\nFeedback (latest first):")
		for _, e := range r.Feedback {
			about := ""
			if e.Tool != "" {
				about = " " + e.Tool
			}
			fmt.Fprintf(w, "  %s %s [%s]%s: %s\n", e.TS.UTC().Format("2006-01-02 15:04"), orDash(e.Agent), orDash(e.Kind), about, e.Message)
		}
	}
}

func joinCounts(cs []Count) string {
	parts := make([]string, len(cs))
	for i, c := range cs {
		parts[i] = fmt.Sprintf("%s %d", c.Name, c.Count)
	}
	return strings.Join(parts, ", ")
}
