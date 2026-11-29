package chattest

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"sync"
	"testing"
	"time"

	ai "github.com/standards-lab/go-ai"
	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-ai/format/completions"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
)

// ModelCall is one tool call a [ToolReply] streams: its call id, the
// tool's name, and its JSON arguments.
type ModelCall struct {
	ID, Name, Args string
}

func frame(t *testing.T, delta map[string]any, finish any, usage any) aitest.Frame {
	t.Helper()
	c := map[string]any{
		"id":      "chatcmpl-1",
		"object":  "chat.completion.chunk",
		"model":   "served",
		"choices": []any{map[string]any{"index": 0, "delta": delta, "finish_reason": finish}},
	}
	if usage != nil {
		c["choices"] = []any{}
		c["usage"] = usage
	}
	b, err := json.Marshal(c)
	if err != nil {
		t.Fatal(err)
	}
	return aitest.Frame{Data: string(b)}
}

func ending(t *testing.T, finish string) []aitest.Frame {
	return []aitest.Frame{
		frame(t, map[string]any{}, finish, nil),
		frame(t, nil, nil, map[string]any{"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}),
		{Data: "[DONE]"},
	}
}

// TextReply is a streamed completion of the assistant's text, one delta
// per text, that stops.
func TextReply(t *testing.T, texts ...string) aitest.RawReply {
	frames := []aitest.Frame{frame(t, map[string]any{"role": "assistant"}, nil, nil)}
	for _, text := range texts {
		frames = append(frames, frame(t, map[string]any{"content": text}, nil, nil))
	}
	return aitest.RawReply{Frames: append(frames, ending(t, "stop")...)}
}

// ToolReply is a streamed completion that calls the tools calls names, in
// order, and finishes for its tool calls.
func ToolReply(t *testing.T, calls ...ModelCall) aitest.RawReply {
	frames := []aitest.Frame{frame(t, map[string]any{"role": "assistant"}, nil, nil)}
	for i, c := range calls {
		frames = append(frames, frame(t, map[string]any{"tool_calls": []any{map[string]any{
			"index": i, "id": c.ID, "type": "function",
			"function": map[string]any{"name": c.Name, "arguments": c.Args},
		}}}, nil, nil))
	}
	return aitest.RawReply{Frames: append(frames, ending(t, "tool_calls")...)}
}

// Requests records the messages of each chat completion request a
// [ChatRoute] answers, safe for concurrent use.
type Requests struct {
	mu   sync.Mutex
	seen [][]aitest.ChatMessage
}

// Messages returns each recorded request's messages, in arrival order.
func (r *Requests) Messages() [][]aitest.ChatMessage {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.seen)
}

// ChatRoute is a chat completions route that records each request in
// seen and answers the nth with the nth of replies, and every request
// past the last with the last.
func ChatRoute(seen *Requests, replies ...aitest.Reply) func(context.Context, aitest.ChatRequest) aitest.Reply {
	return func(_ context.Context, req aitest.ChatRequest) aitest.Reply {
		seen.mu.Lock()
		seen.seen = append(seen.seen, req.Messages)
		seen.mu.Unlock()
		return replies[min(req.Arrival, len(replies))-1]
	}
}

// AgentPolicy is [RecordingPolicy] with a record no test reads.
func AgentPolicy(t *testing.T, maxCalls int, replies ...aitest.Reply) chat.Options {
	t.Helper()
	return RecordingPolicy(t, maxCalls, new(Requests), replies...)
}

// RecordingPolicy is [EndpointPolicy] over a test endpoint whose chat
// completions route is [ChatRoute] of seen and replies.
func RecordingPolicy(t *testing.T, maxCalls int, seen *Requests, replies ...aitest.Reply) chat.Options {
	t.Helper()
	return EndpointPolicy(t, maxCalls, aitest.Serve(t, aitest.Routes{ChatCompletions: ChatRoute(seen, replies...)}))
}

// EndpointPolicy is [Policy] with an agent: a completions client of
// endpoint, the model "agent", fixed instructions, maxCalls model calls,
// and a five-minute lease.
func EndpointPolicy(t *testing.T, maxCalls int, endpoint *aitest.Endpoint) chat.Options {
	t.Helper()
	client, err := ai.New(endpoint.URL(), http.DefaultClient, completions.New(completions.Options{}), ai.Options{})
	if err != nil {
		t.Fatal(err)
	}
	opts := Policy
	opts.Agent, opts.Model, opts.Instructions, opts.MaxCalls, opts.Lease = client, "agent", "Answer from the context.", maxCalls, 5*time.Minute
	return opts
}

// Roles returns each message's role, in order.
func Roles(messages []aitest.ChatMessage) []string {
	var out []string
	for _, m := range messages {
		out = append(out, m.Role)
	}
	return out
}
