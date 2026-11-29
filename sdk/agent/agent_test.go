package agent_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"

	ai "github.com/standards-lab/go-ai"
	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-ai/format/completions"
	"github.com/standards-lab/go-ai/protocol"

	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const served = "served-model"

type call struct {
	id, name, args string
}

func chunk(t *testing.T, delta map[string]any, finish any, usage any) aitest.Frame {
	t.Helper()
	c := map[string]any{
		"id":     "chatcmpl-1",
		"object": "chat.completion.chunk",
		"model":  served,
		"choices": []any{map[string]any{
			"index": 0, "delta": delta, "finish_reason": finish,
		}},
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
		chunk(t, map[string]any{}, finish, nil),
		chunk(t, nil, nil, map[string]any{"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}),
		{Data: "[DONE]"},
	}
}

func textReply(t *testing.T, text string) aitest.Reply {
	frames := []aitest.Frame{
		chunk(t, map[string]any{"role": "assistant"}, nil, nil),
		chunk(t, map[string]any{"content": text}, nil, nil),
	}
	return aitest.RawReply{Frames: append(frames, ending(t, "stop")...)}
}

func toolReply(t *testing.T, calls ...call) aitest.Reply {
	frames := []aitest.Frame{chunk(t, map[string]any{"role": "assistant"}, nil, nil)}
	for i, c := range calls {
		frames = append(frames, chunk(t, map[string]any{"tool_calls": []any{map[string]any{
			"index": i, "id": c.id, "type": "function",
			"function": map[string]any{"name": c.name, "arguments": c.args},
		}}}, nil, nil))
	}
	return aitest.RawReply{Frames: append(frames, ending(t, "tool_calls")...)}
}

func serve(t *testing.T, replies ...aitest.Reply) (*ai.Client, func() []aitest.ChatRequest) {
	t.Helper()
	var mu sync.Mutex
	var reqs []aitest.ChatRequest
	endpoint := aitest.Serve(t, aitest.Routes{
		ChatCompletions: func(_ context.Context, req aitest.ChatRequest) aitest.Reply {
			mu.Lock()
			reqs = append(reqs, req)
			mu.Unlock()
			if req.Arrival > len(replies) {
				return replies[len(replies)-1]
			}
			return replies[req.Arrival-1]
		},
	})
	client, err := ai.New(endpoint.URL(), http.DefaultClient, completions.New(completions.Options{}), ai.Options{})
	if err != nil {
		t.Fatal(err)
	}
	return client, func() []aitest.ChatRequest {
		mu.Lock()
		defer mu.Unlock()
		return slices.Clone(reqs)
	}
}

func user(text string) protocol.Message {
	return protocol.Message{Role: protocol.RoleUser, Content: []protocol.ContentPart{protocol.InputText{Text: text}}}
}

type wireMessage struct {
	Role       string `json:"role"`
	Content    any    `json:"content"`
	ToolCallID string `json:"tool_call_id"`
}

func wireMessages(t *testing.T, req aitest.ChatRequest) []wireMessage {
	t.Helper()
	var body struct {
		Messages []wireMessage `json:"messages"`
	}
	if err := json.Unmarshal(req.Body, &body); err != nil {
		t.Fatal(err)
	}
	return body.Messages
}

func lookup(got *[]string) agent.Tool {
	return agent.Tool{
		Name:        "lookup",
		Description: "Looks a term up.",
		Parameters:  jsontext.Value(`{"type":"object","properties":{"q":{"type":"string"}}}`),
		Run: func(_ context.Context, args jsontext.Value) (string, error) {
			*got = append(*got, string(args))
			return "found", nil
		},
	}
}

func TestRunAnswersWithoutToolCalls(t *testing.T) {
	client, reqs := serve(t, textReply(t, "Hello there"))
	var turns []agent.Turn
	var deltas strings.Builder
	var none []string
	resp, err := agent.Loop{
		Client:       client,
		Model:        "agent",
		Instructions: "Answer briefly.",
		Tools:        []agent.Tool{lookup(&none)},
		MaxCalls:     4,
		OnEvent: func(e protocol.Event) {
			if d, ok := e.(protocol.OutputTextDelta); ok {
				deltas.WriteString(d.Delta)
			}
		},
		OnTurn: func(_ context.Context, turn agent.Turn) error {
			turns = append(turns, turn)
			return nil
		},
	}.Run(t.Context(), []protocol.Item{user("hi")})
	if err != nil {
		t.Fatal(err)
	}
	if got := resp.Response.OutputText(); got != "Hello there" {
		t.Errorf("answer = %q, want %q", got, "Hello there")
	}
	if deltas.String() != "Hello there" {
		t.Errorf("streamed deltas = %q, want %q", deltas.String(), "Hello there")
	}
	if len(reqs()) != 1 {
		t.Fatalf("model calls = %d, want 1", len(reqs()))
	}
	req := reqs()[0]
	if req.Model != "agent" || !req.Stream {
		t.Errorf("request model %q stream %v, want agent, streamed", req.Model, req.Stream)
	}
	if len(req.Messages) != 2 || req.Messages[0].Role != "system" || req.Messages[0].Text != "Answer briefly." ||
		req.Messages[1].Text != "hi" {
		t.Errorf("request messages = %+v, want the system prompt then hi", req.Messages)
	}
	if !strings.Contains(string(req.Body), `"lookup"`) {
		t.Errorf("request body declares no lookup tool: %s", req.Body)
	}
	if len(turns) != 1 {
		t.Fatalf("turns = %d, want 1", len(turns))
	}
	turn := turns[0]
	if turn.Call != 1 || turn.Model != served || turn.Usage.TotalTokens != 15 || len(turn.ToolOutputs) != 0 ||
		len(turn.Output) != 1 || turn.Took <= 0 {
		t.Errorf("turn = %+v, want call 1 by %s, 15 tokens, one output, no tool outputs, a duration", turn, served)
	}
	if len(none) != 0 {
		t.Errorf("lookup ran %d times, want none", len(none))
	}
}

func TestRunToolRoundTrip(t *testing.T) {
	client, reqs := serve(t,
		toolReply(t, call{"call-1", "lookup", `{"q":"mikoshi"}`}),
		textReply(t, "It is a shrine."),
	)
	var args []string
	var turns []agent.Turn
	var called []string
	var results []protocol.FunctionCallOutput
	resp, err := agent.Loop{
		Client:     client,
		Model:      "agent",
		Tools:      []agent.Tool{lookup(&args)},
		MaxCalls:   4,
		OnToolCall: func(fc protocol.FunctionCall) { called = append(called, fc.Name) },
		OnToolResult: func(_ protocol.FunctionCall, out protocol.FunctionCallOutput) {
			results = append(results, out)
		},
		OnTurn: func(_ context.Context, turn agent.Turn) error {
			turns = append(turns, turn)
			return nil
		},
	}.Run(t.Context(), []protocol.Item{user("what is a mikoshi?")})
	if err != nil {
		t.Fatal(err)
	}
	if resp.Response.OutputText() != "It is a shrine." {
		t.Errorf("answer = %q", resp.Response.OutputText())
	}
	if len(args) != 1 || args[0] != `{"q":"mikoshi"}` {
		t.Errorf("lookup args = %q, want one call with {\"q\":\"mikoshi\"}", args)
	}
	if len(called) != 1 || called[0] != "lookup" || len(results) != 1 || results[0].Output != "found" {
		t.Errorf("observed calls %q and results %+v, want lookup and found", called, results)
	}
	if len(reqs()) != 2 {
		t.Fatalf("model calls = %d, want 2", len(reqs()))
	}
	msgs := wireMessages(t, reqs()[1])
	last := msgs[len(msgs)-1]
	if last.Role != "tool" || last.ToolCallID != "call-1" || last.Content != "found" {
		t.Errorf("second request's last message = %+v, want lookup's output for call-1", last)
	}
	if len(turns) != 2 || len(turns[0].ToolOutputs) != 1 || turns[0].ToolOutputs[0].CallID != "call-1" ||
		turns[1].Call != 2 || len(turns[1].ToolOutputs) != 0 {
		t.Fatalf("turns = %+v, want a tool turn then an answer", turns)
	}
	items := turns[0].Items()
	if len(items) != 2 {
		t.Fatalf("first turn's items = %d, want the call and its output", len(items))
	}
	if _, ok := items[0].(protocol.FunctionCall); !ok {
		t.Errorf("first turn's first item = %T, want a FunctionCall", items[0])
	}
	if _, ok := items[1].(protocol.FunctionCallOutput); !ok {
		t.Errorf("first turn's second item = %T, want a FunctionCallOutput", items[1])
	}
}

func TestRunRefusesBadCallsAsErrorOutputs(t *testing.T) {
	client, _ := serve(t,
		toolReply(t,
			call{"call-1", "missing", `{}`},
			call{"call-2", "lookup", `{"q":`},
			call{"call-3", "lookup", `["q"]`},
			call{"call-4", "failing", `{}`},
		),
		textReply(t, "Sorry."),
	)
	var args []string
	var turns []agent.Turn
	failing := agent.Tool{
		Name: "failing",
		Run: func(context.Context, jsontext.Value) (string, error) {
			return "", errors.New("index unavailable")
		},
	}
	resp, err := agent.Loop{
		Client:   client,
		Model:    "agent",
		Tools:    []agent.Tool{lookup(&args), failing},
		MaxCalls: 4,
		OnTurn: func(_ context.Context, turn agent.Turn) error {
			turns = append(turns, turn)
			return nil
		},
	}.Run(t.Context(), []protocol.Item{user("hi")})
	if err != nil {
		t.Fatal(err)
	}
	if resp.Response.OutputText() != "Sorry." {
		t.Errorf("answer = %q, want the loop to go on to Sorry.", resp.Response.OutputText())
	}
	if len(args) != 0 {
		t.Errorf("lookup ran with %q, want malformed arguments refused before it runs", args)
	}
	if len(turns) != 2 || len(turns[0].ToolOutputs) != 4 {
		t.Fatalf("turns = %+v, want four error outputs then an answer", turns)
	}
	if fc, ok := turns[0].Output[1].(protocol.FunctionCall); !ok || fc.Arguments != `"{\"q\":"` {
		t.Errorf("second call = %+v, want its malformed arguments kept as a JSON string", turns[0].Output[1])
	}
	wants := []string{`unknown tool \"missing\"`, "malformed arguments", "malformed arguments", "index unavailable"}
	for i, out := range turns[0].ToolOutputs {
		var body struct {
			Error string `json:"error"`
		}
		if err := json.Unmarshal([]byte(out.Output), &body); err != nil || body.Error == "" {
			t.Errorf("output %d = %q, want an error object", i, out.Output)
		}
		if !strings.Contains(out.Output, wants[i]) {
			t.Errorf("output %d = %q, want it to name %s", i, out.Output, wants[i])
		}
		if want := "call-" + string(rune('1'+i)); out.CallID != want {
			t.Errorf("output %d answers %q, want %q", i, out.CallID, want)
		}
	}
}

func TestRunEndsAtMaxCalls(t *testing.T) {
	client, reqs := serve(t, toolReply(t, call{"call-1", "lookup", `{"q":"again"}`}))
	var args []string
	turns := 0
	_, err := agent.Loop{
		Client:   client,
		Model:    "agent",
		Tools:    []agent.Tool{lookup(&args)},
		MaxCalls: 3,
		OnTurn: func(context.Context, agent.Turn) error {
			turns++
			return nil
		},
	}.Run(t.Context(), []protocol.Item{user("hi")})
	if !errors.Is(err, agent.ErrMaxCalls) {
		t.Fatalf("error = %v, want ErrMaxCalls", err)
	}
	if len(reqs()) != 3 || turns != 3 || len(args) != 3 {
		t.Errorf("model calls %d, turns %d, tool runs %d, want 3 each", len(reqs()), turns, len(args))
	}
}

func TestRunCancelledMidCall(t *testing.T) {
	gate := new(aitest.Gate)
	reply := textReply(t, "never").(aitest.RawReply)
	reply.Hold, reply.HoldAfter = gate, 1
	client, _ := serve(t, reply)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	turns := 0
	done := make(chan error, 1)
	go func() {
		_, err := agent.Loop{
			Client:   client,
			Model:    "agent",
			MaxCalls: 2,
			OnTurn: func(context.Context, agent.Turn) error {
				turns++
				return nil
			},
		}.Run(ctx, []protocol.Item{user("hi")})
		done <- err
	}()
	gate.Await(t, 1)
	cancel()
	err := <-done
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("error = %v, want context.Canceled", err)
	}
	if turns != 0 {
		t.Errorf("turns = %d, want the unfinished call reported to no OnTurn", turns)
	}
}

func TestRunCancelledMidTool(t *testing.T) {
	client, reqs := serve(t, toolReply(t, call{"call-1", "slow", `{}`}), textReply(t, "never"))
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	slow := agent.Tool{
		Name: "slow",
		Run: func(ctx context.Context, _ jsontext.Value) (string, error) {
			cancel()
			<-ctx.Done()
			return "", ctx.Err()
		},
	}
	turns := 0
	_, err := agent.Loop{
		Client:   client,
		Model:    "agent",
		Tools:    []agent.Tool{slow},
		MaxCalls: 2,
		OnTurn: func(context.Context, agent.Turn) error {
			turns++
			return nil
		},
	}.Run(ctx, []protocol.Item{user("hi")})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("error = %v, want context.Canceled", err)
	}
	if turns != 0 || len(reqs()) != 1 {
		t.Errorf("turns %d, model calls %d, want no turn and one call", turns, len(reqs()))
	}
}

func TestRunBeforeAddsItems(t *testing.T) {
	client, reqs := serve(t,
		toolReply(t, call{"call-1", "lookup", `{"q":"x"}`}),
		textReply(t, "Both answered."),
	)
	var args []string
	var calls []int
	var turns []agent.Turn
	_, err := agent.Loop{
		Client:   client,
		Model:    "agent",
		Tools:    []agent.Tool{lookup(&args)},
		MaxCalls: 4,
		Before: func(_ context.Context, call int) ([]protocol.Item, error) {
			calls = append(calls, call)
			if call == 2 {
				return []protocol.Item{user("and another thing")}, nil
			}
			return nil, nil
		},
		OnTurn: func(_ context.Context, turn agent.Turn) error {
			turns = append(turns, turn)
			return nil
		},
	}.Run(t.Context(), []protocol.Item{user("hi")})
	if err != nil {
		t.Fatal(err)
	}
	if len(calls) != 2 || calls[0] != 1 || calls[1] != 2 {
		t.Errorf("Before called with %v, want 1 then 2", calls)
	}
	if len(reqs()) != 2 {
		t.Fatalf("model calls = %d, want 2", len(reqs()))
	}
	msgs := reqs()[1].Messages
	if n := len(msgs); n < 2 || msgs[n-2].Role != "tool" || msgs[n-1].Role != "user" || msgs[n-1].Text != "and another thing" {
		t.Errorf("second request's messages = %+v, want the queued message after the tool output", msgs)
	}
	if len(turns) != 2 || len(turns[0].Input) != 0 || len(turns[1].Input) != 1 {
		t.Fatalf("turns = %+v, want the added message on the second turn's input", turns)
	}
	if items := turns[1].Items(); len(items) != 2 {
		t.Errorf("second turn's items = %d, want the added message and the answer", len(items))
	}
}

func TestRunBeforeErrorEndsAnswer(t *testing.T) {
	client, reqs := serve(t, textReply(t, "never"))
	boom := errors.New("queue unavailable")
	_, err := agent.Loop{
		Client:   client,
		Model:    "agent",
		MaxCalls: 2,
		Before:   func(context.Context, int) ([]protocol.Item, error) { return nil, boom },
	}.Run(t.Context(), []protocol.Item{user("hi")})
	if !errors.Is(err, boom) {
		t.Fatalf("error = %v, want the Before error", err)
	}
	if len(reqs()) != 0 {
		t.Errorf("model calls = %d, want none", len(reqs()))
	}
}

func TestRunRequiresFields(t *testing.T) {
	client, _ := serve(t, textReply(t, "never"))
	cases := map[string]struct {
		loop agent.Loop
		want string
	}{
		"client":   {agent.Loop{Model: "agent", MaxCalls: 1}, "agent: Loop requires a Client"},
		"model":    {agent.Loop{Client: client, MaxCalls: 1}, "agent: Loop requires a Model"},
		"maxcalls": {agent.Loop{Client: client, Model: "agent"}, "agent: Loop requires a positive MaxCalls"},
		"tool run": {agent.Loop{Client: client, Model: "agent", MaxCalls: 1, Tools: []agent.Tool{{Name: "x"}}},
			`agent: Loop requires tool "x"'s Run`},
		"tool default": {agent.Loop{Client: client, Model: "agent", MaxCalls: 1, Tools: []agent.Tool{{Name: "x", Run: func(context.Context, jsontext.Value) (string, error) { return "", nil }, Default: "maybe"}}},
			`agent: Loop requires tool "x"'s Default to be allow, deny, or ask`},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			defer func() {
				if got := recover(); got != c.want {
					t.Errorf("panic = %v, want %q", got, c.want)
				}
			}()
			_, _ = c.loop.Run(t.Context(), []protocol.Item{user("hi")})
		})
	}
}
