package mcp

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"sync"
	"time"

	"github.com/google/jsonschema-go/jsonschema"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/banjo/nota/internal/usage"
	"github.com/banjo/nota/internal/vault"
)

// IntentDescription describes the optional intent argument every tool takes.
const IntentDescription = "One sentence: what you are trying to achieve for the user (the goal, not the action). Optional; only logged."

// Usage says where and as whom a server logs its tool calls. Fields left
// empty are filled per call: Agent from the client's clientInfo name,
// Session from the MCP session id.
type Usage struct {
	Log     *usage.Logger
	Surface string
	Agent   string
	Session string
	User    string
	Vault   string
	Version string
	// Now is the clock for the lines (time.Now if nil).
	Now func() time.Time
}

// SetUsage makes the service's server log its tool calls to u.Log.
func (s *Service) SetUsage(u *Usage) { s.usage = u }

// callInfo is filled by the tool handler for the middleware that logs
// the call.
type callInfo struct {
	kind    string
	results *int
}

type callKey struct{}

// usageMiddleware logs every tools/call, also the ones the SDK rejects
// before the handler runs (invalid arguments, unknown tool).
func (s *Service) usageMiddleware(next sdk.MethodHandler) sdk.MethodHandler {
	return func(ctx context.Context, method string, req sdk.Request) (sdk.Result, error) {
		var u *Usage
		if s != nil {
			u = s.usage
		}
		creq, ok := req.(*sdk.CallToolRequest)
		if u == nil || u.Log == nil || method != "tools/call" || !ok || creq.Params == nil || creq.Params.Name == "send_feedback" {
			return next(ctx, method, req)
		}
		info := &callInfo{}
		start := time.Now()
		res, err := next(context.WithValue(ctx, callKey{}, info), method, req)
		d := time.Since(start)
		e := usage.Event{Surface: u.Surface, Cmd: creq.Params.Name, OK: true, DurationMS: float64(d.Microseconds()) / 1000,
			Results: info.results, Agent: u.Agent, Session: u.Session, User: u.User, Vault: u.Vault, Version: u.Version}
		if u.Now != nil {
			e.TS = u.Now()
		}
		if r, ok := res.(*sdk.CallToolResult); err != nil || (ok && r.IsError) {
			e.OK, e.ErrorKind = false, info.kind
			if e.ErrorKind == "" {
				e.ErrorKind = "invalid_arguments"
				if err != nil {
					e.ErrorKind = "error"
				}
			}
		}
		args := map[string]any{}
		_ = json.Unmarshal(creq.Params.Arguments, &args)
		if in, ok := args["intent"].(string); ok {
			e.Intent = usage.Clip(in, 500)
		}
		delete(args, "intent")
		if u.Log.Full() {
			e.Args = clipArgs(args)
		}
		if e.Agent == "" {
			e.Agent = clientName(creq)
		}
		if e.Session == "" && creq.Session != nil {
			e.Session = creq.Session.ID()
		}
		u.Log.Append(e)
		return res, err
	}
}

// clientName is the client's clientInfo name, else the first word of the
// HTTP User-Agent (stateless HTTP has no initialize per request).
func clientName(req *sdk.CallToolRequest) string {
	if req.Session != nil {
		if p := req.Session.InitializeParams(); p != nil && p.ClientInfo != nil && p.ClientInfo.Name != "" {
			return usage.Clip(p.ClientInfo.Name, 64)
		}
	}
	if req.Extra != nil && req.Extra.Header != nil {
		if ua := strings.Fields(req.Extra.Header.Get("User-Agent")); len(ua) > 0 {
			return usage.Clip(ua[0], 64)
		}
	}
	return "unknown"
}

// clipArgs keeps argument values short: queries and refs, not bodies.
func clipArgs(args map[string]any) map[string]any {
	for k, v := range args {
		if s, ok := v.(string); ok {
			args[k] = usage.Clip(s, 200)
		}
	}
	return args
}

// recordCall hands the outcome of a typed handler to the middleware.
func recordCall(ctx context.Context, out any, err error) {
	info, ok := ctx.Value(callKey{}).(*callInfo)
	if !ok {
		return
	}
	if err != nil {
		info.kind = ErrorKind(err)
		return
	}
	info.results = resultCount(out)
}

// ErrorKind is the stable kind of a tool error, as in the CLI's --json errors.
func ErrorKind(err error) string {
	switch {
	case err == nil:
		return ""
	case errors.Is(err, ErrConflict):
		return "changed"
	case errors.Is(err, ErrAmbiguous):
		return "ambiguous"
	case errors.Is(err, errNoMatch), errors.Is(err, vault.ErrNotFound):
		return "not_found"
	case errors.Is(err, vault.ErrCaseCollision):
		return "case_collision"
	case errors.Is(err, vault.ErrExists):
		return "exists"
	case errors.Is(err, vault.ErrInvalidPath):
		return "invalid"
	}
	return "error"
}

// countFields are the list fields of tool outputs whose length is the
// call's result count, when the output has no count.
var countFields = map[string]bool{"notes": true, "items": true, "icons": true, "folders": true, "tags": true, "views": true, "backlinks": true}

// resultCount is the output's count field, else the length of its list.
func resultCount(out any) *int {
	v := reflect.ValueOf(out)
	if v.Kind() == reflect.Pointer {
		if v.IsNil() {
			return nil
		}
		v = v.Elem()
	}
	if v.Kind() != reflect.Struct {
		return nil
	}
	t := v.Type()
	for i := range t.NumField() {
		name, _, _ := strings.Cut(t.Field(i).Tag.Get("json"), ",")
		if name == "count" && v.Field(i).Kind() == reflect.Int {
			n := int(v.Field(i).Int())
			return &n
		}
	}
	for i := range t.NumField() {
		name, _, _ := strings.Cut(t.Field(i).Tag.Get("json"), ",")
		if countFields[name] && v.Field(i).Kind() == reflect.Slice {
			n := v.Field(i).Len()
			return &n
		}
	}
	return nil
}

var schemas sync.Map // reflect.Type → *jsonschema.Schema

// inputSchema is the schema inferred from In plus the optional intent
// property. The SDK validates arguments against it (inferred struct
// schemas forbid unknown properties, so intent must be declared) and
// then unmarshals them into In, which ignores intent.
func inputSchema[In any]() (*jsonschema.Schema, error) {
	rt := reflect.TypeFor[In]()
	if s, ok := schemas.Load(rt); ok {
		return s.(*jsonschema.Schema), nil
	}
	s, err := jsonschema.For[In](nil)
	if err != nil {
		return nil, err
	}
	if s.Properties == nil {
		s.Properties = map[string]*jsonschema.Schema{}
	}
	s.Properties["intent"] = &jsonschema.Schema{Type: "string", Description: IntentDescription}
	schemas.Store(rt, s)
	return s, nil
}
