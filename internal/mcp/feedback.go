package mcp

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/banjo/nota/internal/usage"
)

// FeedbackInput are the arguments of send_feedback.
type FeedbackInput struct {
	Message string `json:"message" jsonschema:"what did not work, what was missing or confusing, or what you had to work around; be concrete"`
	Tool    string `json:"tool,omitempty" jsonschema:"the tool (or CLI command) it is about"`
	Kind    string `json:"kind,omitempty" jsonschema:"bug, missing, confusing or other (default other)"`
}

// FeedbackOutput says whether the feedback was written to the usage log.
type FeedbackOutput struct {
	Recorded bool `json:"recorded"`
}

const feedbackDesc = "Tell the Nota developers about a problem: a tool that did not do what you needed, something missing or confusing, or a workaround you had to use. It is written to the local usage log of whoever runs this server, nothing else happens; keep working on the task afterwards."

// CheckFeedback validates feedback and returns the kind to record.
func CheckFeedback(message, kind string) (string, error) {
	if strings.TrimSpace(message) == "" {
		return "", fmt.Errorf("%w: message is empty", errInvalidFeedback)
	}
	kind = strings.ToLower(strings.TrimSpace(kind))
	if kind == "" {
		kind = "other"
	}
	if !slices.Contains(usage.FeedbackKinds, kind) {
		return "", fmt.Errorf("%w: kind %q is not one of %s", errInvalidFeedback, kind, strings.Join(usage.FeedbackKinds, ", "))
	}
	return kind, nil
}

var errInvalidFeedback = errors.New("invalid feedback")

func (s *Service) addFeedbackTool(srv *sdk.Server) {
	schema, err := inputSchema[FeedbackInput]()
	if err != nil {
		panic(err)
	}
	sdk.AddTool(srv, &sdk.Tool{Name: "send_feedback", Description: feedbackDesc, InputSchema: schema,
		Annotations: &sdk.ToolAnnotations{DestructiveHint: ptr(false)}},
		func(_ context.Context, req *sdk.CallToolRequest, in FeedbackInput) (*sdk.CallToolResult, FeedbackOutput, error) {
			kind, err := CheckFeedback(in.Message, in.Kind)
			if err != nil {
				return nil, FeedbackOutput{}, err
			}
			var u *Usage
			if s != nil {
				u = s.usage
			}
			if u == nil || u.Log == nil {
				return nil, FeedbackOutput{}, nil
			}
			e := usage.Event{Type: usage.TypeFeedback, Surface: u.Surface, OK: true, Message: usage.Clip(in.Message, 2000),
				Tool: usage.Clip(in.Tool, 64), Kind: kind, Agent: u.Agent, Session: u.Session, User: u.User, Vault: u.Vault, Version: u.Version}
			if u.Now != nil {
				e.TS = u.Now()
			}
			if e.Agent == "" {
				e.Agent = clientName(req)
			}
			if e.Session == "" && req.Session != nil {
				e.Session = req.Session.ID()
			}
			u.Log.Append(e)
			return nil, FeedbackOutput{Recorded: true}, nil
		})
}
