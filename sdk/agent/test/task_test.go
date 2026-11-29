package agent_test

import (
	"context"
	"encoding/json/jsontext"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-ai/protocol"

	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const running = `{"status":"running"}`

func spawn(release map[string]chan struct{}, cancelled chan<- string) agent.Tool {
	return agent.Tool{
		Name: "spawn",
		Run: func(ctx context.Context, _ jsontext.Value) (string, error) {
			gate := release[agent.CallID(ctx)]
			err := agent.Start(ctx, func(ctx context.Context) []protocol.Item {
				select {
				case <-gate:
					return []protocol.Item{user("result of " + agent.CallID(ctx))}
				case <-ctx.Done():
					cancelled <- agent.CallID(ctx)
					return nil
				}
			})
			if err != nil {
				return "", err
			}
			return running, nil
		},
	}
}

func gates(ids ...string) map[string]chan struct{} {
	m := make(map[string]chan struct{}, len(ids))
	for _, id := range ids {
		m[id] = make(chan struct{})
	}
	return m
}

func texts(items []protocol.Item) []string {
	out := make([]string, 0, len(items))
	for _, item := range items {
		m, ok := item.(protocol.Message)
		if !ok || len(m.Content) != 1 {
			out = append(out, "?")
			continue
		}
		text, _ := m.Content[0].(protocol.InputText)
		out = append(out, text.Text)
	}
	return out
}

func lastMessage(t *testing.T, req aitest.ChatRequest) wireMessage {
	t.Helper()
	msgs := wireMessages(t, req)
	return msgs[len(msgs)-1]
}

func TestStartAnswersAtOnceAndDeliversAheadOfTheNextCall(t *testing.T) {
	client, reqs := serve(t,
		toolReply(t, call{"call-1", "spawn", `{}`}),
		textReply(t, "Started."),
		textReply(t, "Done."),
	)
	release := gates("call-1")
	var turns []agent.Turn
	var waits []int
	res, err := agent.Loop{
		Client:   client,
		Model:    "agent",
		Tools:    []agent.Tool{spawn(release, make(chan string, 1))},
		MaxCalls: 4,
		OnWait: func(_ context.Context, running int) {
			waits = append(waits, running)
			close(release["call-1"])
		},
		OnTurn: func(_ context.Context, turn agent.Turn) error {
			turns = append(turns, turn)
			return nil
		},
	}.Run(t.Context(), []protocol.Item{user("hi")})
	if err != nil {
		t.Fatal(err)
	}
	if res.Response.OutputText() != "Done." {
		t.Errorf("answer = %q, want Done. once the task's result is delivered", res.Response.OutputText())
	}
	if len(reqs()) != 3 || len(turns) != 3 {
		t.Fatalf("model calls %d, turns %d, want 3 each", len(reqs()), len(turns))
	}
	if outs := turns[0].ToolOutputs; len(outs) != 1 || outs[0].Output != running {
		t.Errorf("first turn's tool outputs = %+v, want the spawn call answered at once", outs)
	}
	if last := lastMessage(t, reqs()[1]); last.Role != "tool" || last.Content != running {
		t.Errorf("second request's last message = %+v, want the call's output with the task still running", last)
	}
	if !slices.Equal(waits, []int{1}) {
		t.Errorf("waits = %v, want one wait on one task", waits)
	}
	if got := texts(turns[2].Input); !slices.Equal(got, []string{"result of call-1"}) {
		t.Errorf("third turn's input = %q, want the task's result", got)
	}
	if last := reqs()[2].Messages[len(reqs()[2].Messages)-1]; last.Role != "user" || last.Text != "result of call-1" {
		t.Errorf("third request's last message = %+v, want the task's result", last)
	}
}

func TestTasksEndedTogetherAreDeliveredTogether(t *testing.T) {
	gate := new(aitest.Gate)
	held := textReply(t, "Started both.").(aitest.RawReply)
	held.Hold, held.HoldAfter = gate, 1
	client, reqs := serve(t,
		toolReply(t, call{"call-1", "spawn", `{}`}, call{"call-2", "spawn", `{}`}),
		held,
		textReply(t, "Done."),
	)
	release := gates("call-1", "call-2")
	ended := make(chan string, 2)
	var turns []agent.Turn
	waited := 0
	done := make(chan error, 1)
	go func() {
		_, err := agent.Loop{
			Client:    client,
			Model:     "agent",
			Tools:     []agent.Tool{spawn(release, make(chan string, 2))},
			MaxCalls:  4,
			OnWait:    func(context.Context, int) { waited++ },
			OnTaskEnd: func(id string, _ []protocol.Item) { ended <- id },
			OnTurn: func(_ context.Context, turn agent.Turn) error {
				turns = append(turns, turn)
				return nil
			},
		}.Run(t.Context(), []protocol.Item{user("hi")})
		done <- err
	}()
	gate.Await(t, 1)
	close(release["call-2"])
	close(release["call-1"])
	<-ended
	<-ended
	gate.Release(1)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if len(reqs()) != 3 || len(turns) != 3 {
		t.Fatalf("model calls %d, turns %d, want 3 each", len(reqs()), len(turns))
	}
	got := texts(turns[2].Input)
	slices.Sort(got)
	if !slices.Equal(got, []string{"result of call-1", "result of call-2"}) {
		t.Errorf("third turn's input = %q, want both results together", got)
	}
	if waited != 0 {
		t.Errorf("waits = %d, want none with both results ready", waited)
	}
}

func TestWakeCallsTheModelWhileTasksRun(t *testing.T) {
	client, reqs := serve(t,
		toolReply(t, call{"call-1", "spawn", `{}`}),
		textReply(t, "Started."),
		textReply(t, "Noted."),
		textReply(t, "Done."),
	)
	release := gates("call-1")
	wake := make(chan struct{}, 1)
	var turns []agent.Turn
	var waits []int
	res, err := agent.Loop{
		Client:   client,
		Model:    "agent",
		Tools:    []agent.Tool{spawn(release, make(chan string, 1))},
		MaxCalls: 4,
		Wake:     wake,
		Before: func(_ context.Context, call int) ([]protocol.Item, error) {
			if call == 3 {
				return []protocol.Item{user("and another thing")}, nil
			}
			return nil, nil
		},
		OnWait: func(_ context.Context, running int) {
			waits = append(waits, running)
			if len(waits) == 1 {
				wake <- struct{}{}
				return
			}
			close(release["call-1"])
		},
		OnTurn: func(_ context.Context, turn agent.Turn) error {
			turns = append(turns, turn)
			return nil
		},
	}.Run(t.Context(), []protocol.Item{user("hi")})
	if err != nil {
		t.Fatal(err)
	}
	if res.Response.OutputText() != "Done." || len(reqs()) != 4 || len(turns) != 4 {
		t.Fatalf("answer %q after %d calls and %d turns, want Done. after 4 each", res.Response.OutputText(), len(reqs()), len(turns))
	}
	if !slices.Equal(waits, []int{1, 1}) {
		t.Errorf("waits = %v, want two waits on one task", waits)
	}
	if got := texts(turns[2].Input); !slices.Equal(got, []string{"and another thing"}) {
		t.Errorf("third turn's input = %q, want the caller's item after the wake", got)
	}
	if got := texts(turns[3].Input); !slices.Equal(got, []string{"result of call-1"}) {
		t.Errorf("fourth turn's input = %q, want the task's result", got)
	}
}

func TestDeliveryPrecedesBeforeItems(t *testing.T) {
	client, _ := serve(t,
		toolReply(t, call{"call-1", "spawn", `{}`}, call{"call-2", "lookup", `{}`}),
		textReply(t, "Done."),
	)
	release := gates("call-1")
	ended := make(chan string, 1)
	var args []string
	var turns []agent.Turn
	tools := []agent.Tool{spawn(release, make(chan string, 1)), lookup(&args)}
	tools[1].Run = func(context.Context, jsontext.Value) (string, error) {
		close(release["call-1"])
		<-ended
		return "found", nil
	}
	_, err := agent.Loop{
		Client:    client,
		Model:     "agent",
		Tools:     tools,
		MaxCalls:  4,
		OnTaskEnd: func(id string, _ []protocol.Item) { ended <- id },
		Before: func(_ context.Context, call int) ([]protocol.Item, error) {
			if call == 2 {
				return []protocol.Item{user("queued")}, nil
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
	if len(turns) != 2 {
		t.Fatalf("turns = %d, want 2", len(turns))
	}
	if got := texts(turns[1].Input); !slices.Equal(got, []string{"result of call-1", "queued"}) {
		t.Errorf("second turn's input = %q, want the task's result, then Before's item", got)
	}
}

func TestStartOverTheLimitIsRefused(t *testing.T) {
	client, _ := serve(t,
		toolReply(t, call{"call-1", "spawn", `{}`}, call{"call-2", "spawn", `{}`}),
		textReply(t, "One started."),
		textReply(t, "Done."),
	)
	release := gates("call-1", "call-2")
	var turns []agent.Turn
	_, err := agent.Loop{
		Client:   client,
		Model:    "agent",
		Tools:    []agent.Tool{spawn(release, make(chan string, 2))},
		MaxCalls: 4,
		MaxTasks: 1,
		OnWait:   func(context.Context, int) { close(release["call-1"]) },
		OnTurn: func(_ context.Context, turn agent.Turn) error {
			turns = append(turns, turn)
			return nil
		},
	}.Run(t.Context(), []protocol.Item{user("hi")})
	if err != nil {
		t.Fatal(err)
	}
	outs := turns[0].ToolOutputs
	if len(outs) != 2 || outs[0].Output != running {
		t.Fatalf("first turn's tool outputs = %+v, want the first call running", outs)
	}
	if !strings.Contains(outs[1].Output, `"error"`) || !strings.Contains(outs[1].Output, "most tasks: 1 running") {
		t.Errorf("second call's output = %q, want an error output naming the limit", outs[1].Output)
	}
	if got := texts(turns[2].Input); !slices.Equal(got, []string{"result of call-1"}) {
		t.Errorf("third turn's input = %q, want only the started task's result", got)
	}
}

func TestCancellingTheRunCancelsEveryTask(t *testing.T) {
	client, reqs := serve(t,
		toolReply(t, call{"call-1", "spawn", `{}`}, call{"call-2", "spawn", `{}`}),
		textReply(t, "Started both."),
	)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	cancelled := make(chan string, 2)
	_, err := agent.Loop{
		Client:   client,
		Model:    "agent",
		Tools:    []agent.Tool{spawn(gates("call-1", "call-2"), cancelled)},
		MaxCalls: 4,
		OnWait:   func(context.Context, int) { cancel() },
	}.Run(ctx, []protocol.Item{user("hi")})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("error = %v, want context.Canceled", err)
	}
	if len(cancelled) != 2 {
		t.Fatalf("cancelled tasks = %d, want both, ended before Run returns", len(cancelled))
	}
	got := []string{<-cancelled, <-cancelled}
	slices.Sort(got)
	if !slices.Equal(got, []string{"call-1", "call-2"}) {
		t.Errorf("cancelled tasks = %q, want call-1 and call-2", got)
	}
	if len(reqs()) != 2 {
		t.Errorf("model calls = %d, want 2", len(reqs()))
	}
}

func TestWakeUpsCountTowardMaxCalls(t *testing.T) {
	client, reqs := serve(t,
		toolReply(t, call{"call-1", "spawn", `{}`}),
		textReply(t, "Started."),
		textReply(t, "Still waiting."),
	)
	wake := make(chan struct{}, 1)
	cancelled := make(chan string, 1)
	waits := 0
	_, err := agent.Loop{
		Client:   client,
		Model:    "agent",
		Tools:    []agent.Tool{spawn(gates("call-1"), cancelled)},
		MaxCalls: 3,
		Wake:     wake,
		OnWait: func(context.Context, int) {
			waits++
			wake <- struct{}{}
		},
	}.Run(t.Context(), []protocol.Item{user("hi")})
	if !errors.Is(err, agent.ErrMaxCalls) {
		t.Fatalf("error = %v, want ErrMaxCalls", err)
	}
	if len(reqs()) != 3 || waits != 1 {
		t.Errorf("model calls %d, waits %d, want 3 calls, the wake-up's counted, and one wait", len(reqs()), waits)
	}
	if len(cancelled) != 1 {
		t.Errorf("cancelled tasks = %d, want the running task cancelled", len(cancelled))
	}
}

func TestStopReturnsTheEndedTasksItems(t *testing.T) {
	client, reqs := serve(t, toolReply(t, call{"call-1", "spawn", `{}`}, call{"call-2", "lookup", `{"q":"x"}`}))
	release := gates("call-1")
	var args []string
	asking := lookup(&args)
	asking.Default = agent.Ask
	res, err := agent.Loop{
		Client:   client,
		Model:    "agent",
		Tools:    []agent.Tool{spawn(release, make(chan string, 1)), asking},
		MaxCalls: 4,
		OnTurn: func(context.Context, agent.Turn) error {
			close(release["call-1"])
			return nil
		},
	}.Run(t.Context(), []protocol.Item{user("hi")})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Pending) != 1 || res.Pending[0].Call.CallID != "call-2" {
		t.Fatalf("pending = %+v, want call-2", res.Pending)
	}
	if got := texts(res.Ended); !slices.Equal(got, []string{"result of call-1"}) {
		t.Errorf("ended = %q, want the task's result, undelivered", got)
	}
	if len(reqs()) != 1 {
		t.Errorf("model calls = %d, want 1", len(reqs()))
	}
}

func TestStartOutsideALoopErrs(t *testing.T) {
	err := agent.Start(t.Context(), func(context.Context) []protocol.Item { return nil })
	if err == nil {
		t.Fatal("Start outside a Loop returned no error")
	}
}
