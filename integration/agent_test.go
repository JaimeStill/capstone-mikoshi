//go:build integration

package integration_test

import (
	"context"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	ai "github.com/standards-lab/go-ai"
	"github.com/standards-lab/go-ai/format/completions"
	"github.com/standards-lab/go-ai/protocol"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

func liveAgent(t *testing.T) (baseURL, model string) {
	t.Helper()
	baseURL = os.Getenv(integration.AgentEnv)
	if baseURL == "" {
		t.Skipf("%s is not set; set it to a live agent endpoint's base URL to run this test", integration.AgentEnv)
	}
	model = os.Getenv("MIKOSHI_AGENT_MODEL")
	if model == "" {
		model = "agent"
	}
	return baseURL, model
}

func TestAgent_LiveEndpointCompletesAToolCall(t *testing.T) {
	baseURL, _ := liveAgent(t)
	db := integration.Database(t)
	s := integration.Start(t, integration.Options{Database: db, Env: []string{"MIKOSHI_AGENT_BASE_URL=" + baseURL}})
	c := s.Client()
	ctx := createContext(t, c, explicit(contexts.Root, "live"))
	session := createSession(t, c, ctx.ID)

	st := openStream(t, t.Context(), s, messagesOf(ctx.ID, session.ID),
		"Call the list tool once, with no arguments, then tell me in one sentence how many items it returned.")
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	names := eventNames(events)
	if names[len(names)-1] != chat.EventDone {
		t.Fatalf("events = %v, want the answer to end with done", names)
	}
	var called, resulted, answered bool
	for _, e := range events {
		switch e.Type {
		case chat.EventToolCall:
			called = called || decodeData[chat.ToolCall](t, e).Name == "list"
		case chat.EventToolResult:
			resulted = resulted || !strings.Contains(decodeData[chat.ToolResult](t, e).Output, `"error"`)
		case chat.EventTextDelta:
			answered = true
		}
	}
	if !called || !resulted || !answered {
		t.Errorf("events = %v, want a list call, its output, and an answer", names)
	}
}

func TestAgent_LiveEndpointAcceptsAUserMessageAfterToolOutputs(t *testing.T) {
	baseURL, model := liveAgent(t)
	var opts ai.Options
	if token := os.Getenv("MIKOSHI_AGENT_TOKEN"); token != "" {
		opts.Token = func(context.Context) (string, error) { return token, nil }
	}
	client, err := ai.New(baseURL, &http.Client{Timeout: 2 * time.Minute}, completions.New(completions.Options{}), opts)
	if err != nil {
		t.Fatal(err)
	}
	user := func(text string) protocol.Item {
		return protocol.Message{Role: protocol.RoleUser, Content: []protocol.ContentPart{protocol.InputText{Text: text}}}
	}
	req := &protocol.Request{
		Model:        model,
		Instructions: "You answer from the tools' outputs.",
		Tools: []protocol.FunctionTool{{
			Name:        "list",
			Description: "Lists the context's items.",
			Parameters:  []byte(`{"type":"object","properties":{}}`),
		}},
		Input: []protocol.Item{
			user("How many items are in the context?"),
			protocol.FunctionCall{CallID: "call_1", Name: "list", Arguments: `{}`},
			protocol.FunctionCallOutput{CallID: "call_1", Output: `{"items":[]}`},
			user("Also end your answer with the word meadow."),
		},
	}
	var acc protocol.Accumulator
	for e, err := range client.GenerateStream(t.Context(), req) {
		if err != nil {
			t.Fatalf("the endpoint refused a user message after tool outputs: %v", err)
		}
		if err := acc.Add(e); err != nil {
			t.Fatal(err)
		}
	}
	resp := acc.Response()
	if resp.Status != protocol.StatusCompleted {
		t.Fatalf("response status = %s, want completed", resp.Status)
	}
	var text strings.Builder
	for _, item := range resp.Output {
		if m, ok := item.(protocol.Message); ok {
			for _, part := range m.Content {
				if o, ok := part.(protocol.OutputText); ok {
					text.WriteString(o.Text)
				}
			}
		}
	}
	if !strings.Contains(strings.ToLower(text.String()), "meadow") {
		t.Errorf("answer = %q, want it to follow the message after the tool output", text.String())
	}
}
