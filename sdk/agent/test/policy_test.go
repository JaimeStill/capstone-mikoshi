package agent_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/standards-lab/go-ai/protocol"

	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

func TestRulesDecide(t *testing.T) {
	call := func(args string, def agent.Effect) agent.Call {
		return agent.Call{Tool: "lookup", Key: "q", Arguments: jsontext.Value(args), Default: def}
	}
	on := func(effect agent.Effect, values ...string) agent.Rule {
		if len(values) == 0 {
			return agent.Rule{Tool: "lookup", Effect: effect}
		}
		return agent.Rule{Tool: "lookup", Argument: "q", Values: values, Effect: effect}
	}
	cases := map[string]struct {
		rules agent.Rules
		call  agent.Call
		want  agent.Effect
	}{
		"allow":                               {agent.Rules{on(agent.Allow)}, call(`{"q":"a"}`, agent.Ask), agent.Allow},
		"deny":                                {agent.Rules{on(agent.Deny)}, call(`{"q":"a"}`, agent.Allow), agent.Deny},
		"ask":                                 {agent.Rules{on(agent.Ask)}, call(`{"q":"a"}`, agent.Allow), agent.Ask},
		"default":                             {nil, call(`{"q":"a"}`, agent.Ask), agent.Ask},
		"empty default allows":                {nil, call(`{"q":"a"}`, ""), agent.Allow},
		"deny wins":                           {agent.Rules{on(agent.Allow), on(agent.Ask), on(agent.Deny, "a")}, call(`{"q":"a"}`, agent.Allow), agent.Deny},
		"ask over allow":                      {agent.Rules{on(agent.Allow), on(agent.Ask)}, call(`{"q":"a"}`, agent.Allow), agent.Ask},
		"ask over allow, both keyed":          {agent.Rules{on(agent.Allow, "a"), on(agent.Ask, "a", "b")}, call(`{"q":"a"}`, agent.Allow), agent.Ask},
		"keyed allow over whole-tool ask":     {agent.Rules{on(agent.Ask), on(agent.Allow, "a")}, call(`{"q":"a"}`, agent.Ask), agent.Allow},
		"keyed ask over whole-tool allow":     {agent.Rules{on(agent.Ask, "a"), on(agent.Allow)}, call(`{"q":"a"}`, agent.Allow), agent.Ask},
		"whole-tool deny over keyed allow":    {agent.Rules{on(agent.Allow, "a"), on(agent.Deny)}, call(`{"q":"a"}`, agent.Allow), agent.Deny},
		"a missed keyed allow leaves the ask": {agent.Rules{on(agent.Ask), on(agent.Allow, "b")}, call(`{"q":"a"}`, agent.Allow), agent.Ask},
		"value misses":                        {agent.Rules{on(agent.Deny, "b", "c")}, call(`{"q":"a"}`, agent.Allow), agent.Allow},
		"argument absent":                     {agent.Rules{on(agent.Deny, "a")}, call(`{}`, agent.Allow), agent.Allow},
		"other tool":                          {agent.Rules{{Tool: "fetch", Effect: agent.Deny}}, call(`{"q":"a"}`, agent.Allow), agent.Allow},
		"number value":                        {agent.Rules{{Tool: "lookup", Argument: "n", Values: []string{"7"}, Effect: agent.Deny}}, call(`{"n": 7}`, agent.Allow), agent.Deny},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			got, err := c.rules.Decide(t.Context(), c.call)
			if err != nil {
				t.Fatal(err)
			}
			if got != c.want {
				t.Errorf("effect = %q, want %q", got, c.want)
			}
		})
	}
	if _, err := (agent.Rules{{Tool: "lookup", Effect: "maybe"}}).Decide(t.Context(), call(`{}`, agent.Allow)); err == nil {
		t.Error("a rule with effect maybe decided, want an error")
	}
}

func fetch(got *[]string, def agent.Effect) agent.Tool {
	return agent.Tool{
		Name:    "fetch",
		Default: def,
		Run: func(_ context.Context, args jsontext.Value) (string, error) {
			*got = append(*got, string(args))
			return "fetched", nil
		},
	}
}

type recorder struct {
	turns   []agent.Turn
	results []protocol.FunctionCallOutput
	calls   []string
}

func (r *recorder) hook(l agent.Loop) agent.Loop {
	l.OnToolCall = func(fc protocol.FunctionCall) { r.calls = append(r.calls, fc.CallID) }
	l.OnToolResult = func(_ protocol.FunctionCall, out protocol.FunctionCallOutput) {
		r.results = append(r.results, out)
	}
	l.OnTurn = func(_ context.Context, turn agent.Turn) error {
		r.turns = append(r.turns, turn)
		return nil
	}
	return l
}

func (r *recorder) items(start ...protocol.Item) []protocol.Item {
	items := start
	for _, turn := range r.turns {
		items = append(items, turn.Items()...)
	}
	return items
}

func outputs(turn agent.Turn) map[string]string {
	m := map[string]string{}
	for _, o := range turn.ToolOutputs {
		m[o.CallID] = o.Output
	}
	return m
}

func errorText(t *testing.T, output string) string {
	t.Helper()
	var body struct {
		Error string `json:"error"`
	}
	if err := json.Unmarshal([]byte(output), &body); err != nil || body.Error == "" {
		t.Fatalf("output %q is not an error object", output)
	}
	return body.Error
}

func TestRunMixedCallsStopAtAsk(t *testing.T) {
	client, reqs := serve(t, toolReply(t,
		call{"c1", "lookup", `{"q":"open"}`},
		call{"c2", "lookup", `{"q":"secret"}`},
		call{"c3", "lookup", `{"q":"careful"}`},
		call{"c4", "fetch", `{}`},
	), textReply(t, "never"))
	var looked, fetched []string
	var r recorder
	res, err := r.hook(agent.Loop{
		Client:   client,
		Model:    "agent",
		Tools:    []agent.Tool{lookup(&looked), fetch(&fetched, "")},
		MaxCalls: 4,
		Policy: agent.Rules{
			{Tool: "lookup", Effect: agent.Allow},
			{Tool: "lookup", Argument: "q", Values: []string{"secret"}, Effect: agent.Deny},
			{Tool: "lookup", Argument: "q", Values: []string{"careful"}, Effect: agent.Ask},
		},
	}).Run(t.Context(), []protocol.Item{user("hi")})
	if err != nil {
		t.Fatal(err)
	}
	if len(reqs()) != 1 {
		t.Fatalf("model calls = %d, want the answer stopped after 1", len(reqs()))
	}
	if len(res.Pending) != 1 || res.Pending[0].Call.CallID != "c3" || res.Response == nil {
		t.Fatalf("result = %+v, want c3 pending and the stopped call's response", res)
	}
	if len(looked) != 1 || looked[0] != `{"q":"open"}` || len(fetched) != 1 {
		t.Errorf("lookup ran with %q, fetch %d times, want the allowed lookup and the default-allowed fetch", looked, len(fetched))
	}
	if len(r.turns) != 1 {
		t.Fatalf("turns = %d, want the stopped turn reported", len(r.turns))
	}
	turn := r.turns[0]
	if len(turn.Pending) != 1 || turn.Pending[0].Call.CallID != "c3" {
		t.Errorf("turn's pending = %+v, want c3", turn.Pending)
	}
	outs := outputs(turn)
	if len(turn.ToolOutputs) != 3 || turn.ToolOutputs[0].CallID != "c1" || turn.ToolOutputs[1].CallID != "c2" ||
		turn.ToolOutputs[2].CallID != "c4" {
		t.Fatalf("turn's outputs = %+v, want c1, c2, c4 in call order", turn.ToolOutputs)
	}
	if outs["c1"] != "found" || outs["c4"] != "fetched" {
		t.Errorf("outputs = %v, want c1 found and c4 fetched", outs)
	}
	if msg := errorText(t, outs["c2"]); !strings.Contains(msg, "denies") {
		t.Errorf("denied output = %q, want the policy's denial", msg)
	}
	if len(r.calls) != 4 || len(r.results) != 3 {
		t.Errorf("observed %d calls and %d results, want 4 and 3", len(r.calls), len(r.results))
	}
}

func TestRunToolDefaults(t *testing.T) {
	cases := map[agent.Effect]int{"": 1, agent.Allow: 1, agent.Deny: 0, agent.Ask: 0}
	for def, runs := range cases {
		t.Run(fmt.Sprintf("default %q", def), func(t *testing.T) {
			client, _ := serve(t, toolReply(t, call{"c1", "fetch", `{}`}), textReply(t, "done"))
			var fetched []string
			var r recorder
			res, err := r.hook(agent.Loop{
				Client: client, Model: "agent", MaxCalls: 4,
				Tools: []agent.Tool{fetch(&fetched, def)},
			}).Run(t.Context(), []protocol.Item{user("hi")})
			if err != nil {
				t.Fatal(err)
			}
			if len(fetched) != runs {
				t.Errorf("fetch ran %d times, want %d", len(fetched), runs)
			}
			if stopped := len(res.Pending) == 1; stopped != (def == agent.Ask) {
				t.Errorf("pending = %+v, want a stop only for ask", res.Pending)
			}
			if def == agent.Deny {
				errorText(t, r.turns[0].ToolOutputs[0].Output)
			}
		})
	}
}

func TestRunPermissionKeyAndNormalize(t *testing.T) {
	ids := map[string]string{"/a/b": "id-b", "/a/c": "id-c"}
	var ran []string
	var seen []agent.Call
	analyze := agent.Tool{
		Name:    "analyze",
		Key:     "target",
		Default: agent.Ask,
		Normalize: func(_ context.Context, args jsontext.Value) (jsontext.Value, error) {
			var a struct {
				Target string `json:"target"`
			}
			if err := json.Unmarshal(args, &a); err != nil {
				return nil, err
			}
			id, ok := ids[a.Target]
			if !ok {
				return nil, fmt.Errorf("unknown target %q", a.Target)
			}
			return jsontext.Value(`{"target":"` + id + `"}`), nil
		},
		Run: func(_ context.Context, args jsontext.Value) (string, error) {
			ran = append(ran, string(args))
			return "analyzed", nil
		},
	}
	client, _ := serve(t,
		toolReply(t,
			call{"c1", "analyze", `{"target":"/a/b"}`},
			call{"c2", "analyze", `{"target":"/a/c"}`},
			call{"c3", "analyze", `{"target":"/nowhere"}`},
		),
		textReply(t, "done"),
	)
	var r recorder
	loop := r.hook(agent.Loop{
		Client: client, Model: "agent", MaxCalls: 4,
		Tools: []agent.Tool{analyze},
		Policy: agent.PolicyFunc(func(ctx context.Context, c agent.Call) (agent.Effect, error) {
			seen = append(seen, c)
			return agent.Rules{{Tool: "analyze", Argument: "target", Values: []string{"id-b"}, Effect: agent.Deny}}.Decide(ctx, c)
		}),
	})
	start := []protocol.Item{user("hi")}
	res, err := loop.Run(t.Context(), start)
	if err != nil {
		t.Fatal(err)
	}
	if len(seen) != 2 || seen[0].Key != "target" || seen[0].Default != agent.Ask ||
		string(seen[0].Arguments) != `{"target":"id-b"}` || string(seen[1].Arguments) != `{"target":"id-c"}` {
		t.Fatalf("policy saw %+v, want the two resolvable calls, normalized, with their key and default", seen)
	}
	outs := outputs(r.turns[0])
	if msg := errorText(t, outs["c1"]); !strings.Contains(msg, "denies") {
		t.Errorf("c1's output = %q, want the policy's denial of the normalized target", msg)
	}
	if msg := errorText(t, outs["c3"]); !strings.Contains(msg, `unknown target "/nowhere"`) {
		t.Errorf("c3's output = %q, want the normalizing step's error", msg)
	}
	if len(res.Pending) != 1 {
		t.Fatalf("pending = %+v, want c2", res.Pending)
	}
	p := res.Pending[0]
	if p.Call.CallID != "c2" || p.Call.Arguments != `{"target":"/a/c"}` || string(p.Arguments) != `{"target":"id-c"}` || p.Value != "id-c" {
		t.Errorf("pending = %+v, want c2 as the model made it, its normalized arguments, and key value id-c", p)
	}
	if _, err := loop.Resume(t.Context(), r.items(start...), []agent.Decision{{CallID: "c2", Approve: true}}); err != nil {
		t.Fatal(err)
	}
	if len(ran) != 1 || ran[0] != `{"target":"id-c"}` {
		t.Errorf("analyze ran with %q, want the approved call's normalized arguments", ran)
	}
}

func TestResumeApprovesAndDenies(t *testing.T) {
	client, reqs := serve(t,
		toolReply(t,
			call{"c1", "lookup", `{"q":"one"}`},
			call{"c2", "lookup", `{"q":"two"}`},
			call{"c3", "lookup", `{"q":"three"}`},
		),
		textReply(t, "Done."),
	)
	var looked []string
	var r recorder
	loop := r.hook(agent.Loop{
		Client: client, Model: "agent", MaxCalls: 4,
		Tools:  []agent.Tool{lookup(&looked)},
		Policy: agent.Rules{{Tool: "lookup", Effect: agent.Ask}},
	})
	start := []protocol.Item{user("hi")}
	stopped, err := loop.Run(t.Context(), start)
	if err != nil {
		t.Fatal(err)
	}
	if len(stopped.Pending) != 3 || len(looked) != 0 {
		t.Fatalf("pending %d, lookups %d, want three pending and none run", len(stopped.Pending), len(looked))
	}
	res, err := loop.Resume(t.Context(), r.items(start...), []agent.Decision{
		{CallID: "c3", Approve: false},
		{CallID: "c1", Approve: true},
		{CallID: "c2", Approve: false, Note: "not that one"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if res.Response.OutputText() != "Done." || len(res.Pending) != 0 {
		t.Errorf("result = %+v, want the resumed answer", res)
	}
	if len(looked) != 1 || looked[0] != `{"q":"one"}` {
		t.Errorf("lookup ran with %q, want the approved call alone", looked)
	}
	if len(r.turns) != 3 {
		t.Fatalf("turns = %d, want the stopped turn, the decided calls, and the answer", len(r.turns))
	}
	decided := r.turns[1]
	if decided.Call != 0 || len(decided.Output) != 0 || len(decided.ToolOutputs) != 3 ||
		decided.ToolOutputs[0].CallID != "c1" || decided.ToolOutputs[2].CallID != "c3" {
		t.Fatalf("decided turn = %+v, want call 0 holding the three outputs in call order", decided)
	}
	outs := outputs(decided)
	if outs["c1"] != "found" {
		t.Errorf("c1's output = %q, want found", outs["c1"])
	}
	if want := `{"error":"the person denied the call","note":"not that one"}`; outs["c2"] != want {
		t.Errorf("c2's output = %s, want %s", outs["c2"], want)
	}
	if want := `{"error":"the person denied the call"}`; outs["c3"] != want {
		t.Errorf("c3's output = %s, want %s", outs["c3"], want)
	}
	if r.turns[2].Call != 1 {
		t.Errorf("resumed model call numbered %d, want 1", r.turns[2].Call)
	}
	if len(reqs()) != 2 {
		t.Fatalf("model calls = %d, want 2", len(reqs()))
	}
	msgs := wireMessages(t, reqs()[1])
	var answered []string
	for _, m := range msgs {
		if m.Role == "tool" {
			answered = append(answered, m.ToolCallID)
		}
	}
	if strings.Join(answered, ",") != "c1,c2,c3" {
		t.Errorf("resumed request answers %v, want c1, c2, c3", answered)
	}
}

func TestResumeRechecksPolicy(t *testing.T) {
	client, _ := serve(t, toolReply(t, call{"c1", "lookup", `{"q":"x"}`}), textReply(t, "Denied, then."))
	var looked []string
	var r recorder
	loop := r.hook(agent.Loop{
		Client: client, Model: "agent", MaxCalls: 4,
		Tools:  []agent.Tool{lookup(&looked)},
		Policy: agent.Rules{{Tool: "lookup", Effect: agent.Ask}},
	})
	start := []protocol.Item{user("hi")}
	if _, err := loop.Run(t.Context(), start); err != nil {
		t.Fatal(err)
	}
	loop.Policy = agent.Rules{{Tool: "lookup", Effect: agent.Ask}, {Tool: "lookup", Argument: "q", Values: []string{"x"}, Effect: agent.Deny}}
	if _, err := loop.Resume(t.Context(), r.items(start...), []agent.Decision{{CallID: "c1", Approve: true}}); err != nil {
		t.Fatal(err)
	}
	if len(looked) != 0 {
		t.Errorf("lookup ran with %q, want the deny added since the stop to win", looked)
	}
	if msg := errorText(t, r.turns[1].ToolOutputs[0].Output); !strings.Contains(msg, "denies") {
		t.Errorf("output = %q, want the policy's denial", msg)
	}
}

func TestResumeStopsAgainAtNextAsk(t *testing.T) {
	client, reqs := serve(t,
		toolReply(t, call{"c1", "lookup", `{"q":"a"}`}),
		toolReply(t, call{"c2", "lookup", `{"q":"b"}`}),
		textReply(t, "never"),
	)
	var looked []string
	var r recorder
	loop := r.hook(agent.Loop{
		Client: client, Model: "agent", MaxCalls: 4,
		Tools:  []agent.Tool{lookup(&looked)},
		Policy: agent.Rules{{Tool: "lookup", Effect: agent.Ask}},
	})
	start := []protocol.Item{user("hi")}
	if _, err := loop.Run(t.Context(), start); err != nil {
		t.Fatal(err)
	}
	res, err := loop.Resume(t.Context(), r.items(start...), []agent.Decision{{CallID: "c1", Approve: true}})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Pending) != 1 || res.Pending[0].Call.CallID != "c2" {
		t.Fatalf("pending = %+v, want c2", res.Pending)
	}
	if len(reqs()) != 2 || len(looked) != 1 {
		t.Errorf("model calls %d, lookups %d, want 2 and 1", len(reqs()), len(looked))
	}
	_, err = loop.Run(t.Context(), r.items(start...))
	if !errors.Is(err, agent.ErrPending) {
		t.Errorf("Run over a stopped session = %v, want ErrPending", err)
	}
	if len(reqs()) != 2 {
		t.Errorf("model calls = %d, want none while c2 is pending", len(reqs()))
	}
}

func TestResumeRefusesBadDecisions(t *testing.T) {
	client, reqs := serve(t, textReply(t, "never"))
	var looked []string
	loop := agent.Loop{Client: client, Model: "agent", MaxCalls: 4, Tools: []agent.Tool{lookup(&looked)}}
	session := []protocol.Item{
		user("hi"),
		protocol.FunctionCall{CallID: "c1", Name: "lookup", Arguments: `{"q":"a"}`},
		protocol.FunctionCall{CallID: "c2", Name: "lookup", Arguments: `{"q":"b"}`},
		protocol.FunctionCallOutput{CallID: "c2", Output: "found"},
	}
	cases := map[string][]agent.Decision{
		"undecided": nil,
		"twice":     {{CallID: "c1", Approve: true}, {CallID: "c1"}},
		"answered":  {{CallID: "c1", Approve: true}, {CallID: "c2", Approve: true}},
		"unknown":   {{CallID: "c1", Approve: true}, {CallID: "c9"}},
	}
	for name, decisions := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := loop.Resume(t.Context(), session, decisions); !errors.Is(err, agent.ErrDecisions) {
				t.Errorf("error = %v, want ErrDecisions", err)
			}
		})
	}
	if _, err := loop.Resume(t.Context(), []protocol.Item{user("hi")}, nil); !errors.Is(err, agent.ErrNothingPending) {
		t.Errorf("error = %v, want ErrNothingPending", err)
	}
	if len(looked) != 0 || len(reqs()) != 0 {
		t.Errorf("lookups %d, model calls %d, want nothing run", len(looked), len(reqs()))
	}
}

func TestRunPolicyErrorEndsAnswer(t *testing.T) {
	client, _ := serve(t, toolReply(t, call{"c1", "lookup", `{"q":"a"}`}))
	var looked []string
	boom := errors.New("rules unavailable")
	_, err := agent.Loop{
		Client: client, Model: "agent", MaxCalls: 4,
		Tools:  []agent.Tool{lookup(&looked)},
		Policy: agent.PolicyFunc(func(context.Context, agent.Call) (agent.Effect, error) { return "", boom }),
	}.Run(t.Context(), []protocol.Item{user("hi")})
	if !errors.Is(err, boom) {
		t.Fatalf("error = %v, want the policy's error", err)
	}
	if len(looked) != 0 {
		t.Errorf("lookup ran %d times, want none", len(looked))
	}
}

func waiting(ids *[]string, suspend *bool) agent.Tool {
	return agent.Tool{
		Name: "wait",
		Run: func(ctx context.Context, _ jsontext.Value) (string, error) {
			*ids = append(*ids, agent.CallID(ctx))
			if *suspend {
				return "", fmt.Errorf("the child asks: %w", agent.ErrSuspend)
			}
			return "waited", nil
		},
	}
}

func TestRunSuspendedCallStopsTheAnswerAndResumeRunsItAgain(t *testing.T) {
	client, reqs := serve(t,
		toolReply(t, call{"c1", "wait", `{}`}, call{"c2", "lookup", `{"q":"open"}`}),
		textReply(t, "Done."),
	)
	var ids, looked []string
	suspend := true
	var r recorder
	loop := r.hook(agent.Loop{
		Client: client, Model: "agent", MaxCalls: 4,
		Tools: []agent.Tool{waiting(&ids, &suspend), lookup(&looked)},
	})
	start := []protocol.Item{user("hi")}
	res, err := loop.Run(t.Context(), start)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Suspended) != 1 || res.Suspended[0].CallID != "c1" || len(res.Pending) != 0 || res.Response == nil {
		t.Fatalf("result = %+v, want c1 suspended and the stopped call's response", res)
	}
	if len(ids) != 1 || ids[0] != "c1" {
		t.Errorf("wait ran for calls %v, want c1, its ctx carrying the call's id", ids)
	}
	if len(r.turns) != 1 || len(r.turns[0].Suspended) != 1 || len(r.turns[0].ToolOutputs) != 1 || r.turns[0].ToolOutputs[0].CallID != "c2" {
		t.Fatalf("turns = %+v, want one turn holding c2's output and c1 suspended", r.turns)
	}
	if len(r.results) != 1 {
		t.Errorf("results = %d, want only c2's: a suspended call reports none", len(r.results))
	}

	again, err := loop.Resume(t.Context(), r.items(start...), []agent.Decision{{CallID: "c1", Approve: true}})
	if err != nil {
		t.Fatal(err)
	}
	if len(again.Suspended) != 1 || again.Response != nil || len(reqs()) != 1 {
		t.Fatalf("result = %+v after %d model calls, want c1 suspended again before any model call", again, len(reqs()))
	}
	if len(r.turns) != 2 || r.turns[1].Call != 0 || len(r.turns[1].ToolOutputs) != 0 || len(r.turns[1].Suspended) != 1 {
		t.Fatalf("resume's turn = %+v, want call 0 with no outputs and c1 suspended", r.turns[len(r.turns)-1])
	}

	suspend = false
	done, err := loop.Resume(t.Context(), r.items(start...), []agent.Decision{{CallID: "c1", Approve: true}})
	if err != nil {
		t.Fatal(err)
	}
	if done.Response.OutputText() != "Done." || len(done.Suspended) != 0 {
		t.Errorf("result = %+v, want the answer once the tool gives its output", done)
	}
	if outs := outputs(r.turns[2]); r.turns[2].Call != 0 || outs["c1"] != "waited" {
		t.Errorf("resume's turn = %+v, want call 0 with c1's output", r.turns[2])
	}
	if len(ids) != 3 {
		t.Errorf("wait ran %d times, want once per run and resume", len(ids))
	}
}

func TestCallIDOutsideARun(t *testing.T) {
	if got := agent.CallID(t.Context()); got != "" {
		t.Errorf("CallID = %q, want empty outside a tool's run", got)
	}
}

func TestUnansweredTakesACallIDReusedAfterItsAnswerAsPending(t *testing.T) {
	first := protocol.FunctionCall{CallID: "c1", Name: "fetch", Arguments: `{"target":"a"}`}
	again := protocol.FunctionCall{CallID: "c1", Name: "fetch", Arguments: `{"target":"b"}`}
	other := protocol.FunctionCall{CallID: "c2", Name: "fetch", Arguments: `{}`}
	items := []protocol.Item{
		user("hi"), first, protocol.FunctionCallOutput{CallID: "c1", Output: `{}`},
		again, other, protocol.FunctionCallOutput{CallID: "c2", Output: `{}`},
	}
	got := agent.Unanswered(items)
	if len(got) != 1 || got[0].Arguments != again.Arguments {
		t.Fatalf("unanswered = %+v, want the reused c1 of the later turn alone", got)
	}
}
