package agent

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"

	ai "github.com/standards-lab/go-ai"
	"github.com/standards-lab/go-ai/protocol"
)

// ErrMaxCalls is the error Loop.Run's answer ends with once it has made its most model calls and
// the last of them still called tools; it is wrapped, matched with errors.Is.
var ErrMaxCalls = errors.New("agent: the answer reached its most model calls")

// ErrPending is the error Loop.Run returns, wrapped, when the session's items hold a function call
// with no output: the model can't be called until Loop.Resume decides it.
var ErrPending = errors.New("agent: the session holds calls awaiting a decision")

// ErrNothingPending is the error Loop.Resume returns, wrapped, when the session's items hold no
// function call without an output.
var ErrNothingPending = errors.New("agent: the session holds no call awaiting a decision")

// ErrDecisions is the error Loop.Resume returns, wrapped, when its decisions don't decide every
// pending call exactly once.
var ErrDecisions = errors.New("agent: the decisions don't decide every pending call exactly once")

// ErrSuspend is the error a Tool's Run returns, wrapped or not, to leave its call without an
// output for now, as a tool does that waits on a decision of its own: the call joins its turn's
// Suspended calls, and the answer stops as it does at an ask. Loop.Resume takes the call up as a
// pending call, and a decision approving it runs the tool again.
var ErrSuspend = errors.New("agent: the tool's call waits")

type callKey struct{}

// CallID returns the id of the function call whose Tool.Run ctx is, or "" for any other ctx.
func CallID(ctx context.Context) string {
	id, _ := ctx.Value(callKey{}).(string)
	return id
}

// Tool is a function the model may call: its name, its description, the JSON Schema of its
// arguments, the function that runs it, and how a Loop's Policy sees its calls. Run takes the
// call's arguments, a JSON object, and returns the output the model reads; an error Run returns is
// sent to the model as the call's output, in place of one, and the answer goes on, except an error
// matching ErrSuspend, which leaves the call without an output.
type Tool struct {
	// Name is the name the model calls the tool by, 1 to 64 letters, digits, underscores, and
	// hyphens, unique among a Loop's tools.
	Name string
	// Description tells the model what the tool does and when to call it.
	Description string
	// Parameters is the JSON Schema object of the tool's arguments; empty declares none.
	Parameters jsontext.Value
	// Run runs one call of the tool with its arguments, a JSON object; its ctx carries the call's
	// id, which CallID returns. It is required.
	Run func(ctx context.Context, args jsontext.Value) (string, error)
	// Key is the tool's permission key, the argument whose value names what a call reaches, such
	// as a target; empty declares none.
	Key string
	// Normalize rewrites a call's arguments, a JSON object, before the policy check, and Run
	// takes what it returns, such as a target named by path rewritten to its id. An error it
	// returns, or arguments that aren't a JSON object, are sent to the model as the call's output.
	// Nil leaves the arguments as the model sent them.
	Normalize func(ctx context.Context, args jsontext.Value) (jsontext.Value, error)
	// Default is the effect of a call no rule decides; empty is Allow.
	Default Effect
}

// Turn is one completed model call of an answer: the items added to the input before it, its
// output items, the outputs of the tools it called that ran or were denied, in its calls' order,
// the calls awaiting a decision, the calls whose tools suspended them, its usage, the model that
// served it, and how long the call took, from its request to its stream's end, the tools' runs not
// counted. A turn Loop.Resume reports ahead of its first model call has Call 0 and holds only the
// outputs of the calls it decided and the calls whose tools suspended them again.
type Turn struct {
	// Call is the model call's place in its answer, from 1, or 0 for Loop.Resume's decided calls.
	Call int
	// Input holds the items added ahead of the call, in order: the items of the background tasks
	// that ended since the last call, in the order they ended, then the items Loop.Before added.
	Input []protocol.Item
	// Output holds the model's output items, in order.
	Output []protocol.Item
	// ToolOutputs holds an output for each function call in Output that ran or was denied, in the
	// calls' order, or, at Call 0, for each call Loop.Resume decided that its tool did not suspend,
	// in the calls' order.
	ToolOutputs []protocol.FunctionCallOutput
	// Pending holds the function calls in Output the policy asks a person to decide, in order.
	Pending []Pending
	// Suspended holds the function calls whose tools' Run returned ErrSuspend, in order: each has
	// no output among the turn's items.
	Suspended []protocol.FunctionCall
	// Usage counts the call's tokens.
	Usage protocol.Usage
	// Model is the model that answered, as the endpoint reports it.
	Model string
	// Took is how long the model call took.
	Took time.Duration
}

// Items returns the turn's items in the order a session holds them: Input, then Output, then
// ToolOutputs. A pending or suspended call has no output among them.
func (t Turn) Items() []protocol.Item {
	items := make([]protocol.Item, 0, len(t.Input)+len(t.Output)+len(t.ToolOutputs))
	items = append(items, t.Input...)
	items = append(items, t.Output...)
	for _, o := range t.ToolOutputs {
		items = append(items, o)
	}
	return items
}

// Pending is a function call the policy asks a person to decide: the call as the model made it,
// its arguments after its tool's Normalize, and its value of its tool's permission key.
type Pending struct {
	// Call is the function call as the model made it.
	Call protocol.FunctionCall
	// Arguments is the call's JSON object of arguments, after its tool's Normalize.
	Arguments jsontext.Value
	// Value is the call's value of its tool's permission key, as Call.Value returns it; empty when
	// the tool declares no key or the call doesn't name it.
	Value string
}

// Decision is a person's decision on a pending call: approve it, or deny it with an optional note
// the model reads.
type Decision struct {
	// CallID is the pending call's id.
	CallID string
	// Approve runs the call, unless the policy now denies it; false denies it.
	Approve bool
	// Note is sent to the model with a denial; empty sends none.
	Note string
}

// Result is how an answer ended: the last model call's response, and the calls awaiting a
// decision, the suspended calls, and the items of the background tasks that ended after the last
// model call, when the answer stopped for them, all empty when the model answered.
type Result struct {
	// Response is the last model call's response, nil when Loop.Resume or Loop.Await stopped
	// before calling the model.
	Response *protocol.Response
	// Pending holds the last model call's calls awaiting a decision, in order.
	Pending []Pending
	// Suspended holds the last turn's calls whose tools suspended them, in order.
	Suspended []protocol.FunctionCall
	// Ended holds the items of the background tasks that ended after the last model call, in the
	// order they ended, which the answer stopped before delivering; the caller delivers them once
	// the session goes on, such as through Loop.Before.
	Ended []protocol.Item
}

// Store holds sessions' items: Items returns a session's items in order, the items of each turn
// Append has added, and Append adds a turn to the session's end.
type Store interface {
	// Items returns the session's items, oldest first.
	Items(ctx context.Context, session string) ([]protocol.Item, error)
	// Append adds turn's items to the session's end.
	Append(ctx context.Context, session string, turn Turn) error
}

// Loop answers a session: it calls the model with the session's items, checks each tool call the
// model makes against its Policy, runs the allowed calls and denies the denied ones, and calls the
// model again with their outputs, until the model answers with no tool calls and no background
// task runs, or a call asks for a person's decision. A tool's Run starts a background task with
// Start; the items of the tasks that ended are added ahead of the next model call, together. When
// the model answers with no tool calls while tasks run, the loop waits for a task's end or a wake
// on Wake, then calls the model again; each such call counts toward MaxCalls. Client, Model, and a
// positive MaxCalls are required; every other field's zero value leaves its part out.
type Loop struct {
	// Client sends the model calls. It is required.
	Client *ai.Client
	// Model names the model to call. It is required.
	Model string
	// Instructions is the system prompt, sent with every model call.
	Instructions string
	// Tools are the tools the model may call.
	Tools []Tool
	// Policy decides each tool call's effect; nil gives every call its tool's Default.
	Policy Policy
	// MaxCalls is the most model calls one answer makes, the calls after a wait counted. It is
	// required to be positive.
	MaxCalls int
	// MaxTasks is the most background tasks one answer runs at once; Start refuses a task beyond
	// it with ErrTaskLimit. Zero sets no limit.
	MaxTasks int
	// Wake wakes the loop while it waits on its tasks: once it receives, the loop calls Before and
	// the model. The loop takes a waiting wake ahead of each call to Before, so a wake sent while
	// the loop doesn't wait is taken by the next Before; a channel of capacity one, sent to without
	// blocking, holds one wake. Nil wakes the loop only at a task's end.
	Wake <-chan struct{}
	// Before is called ahead of each model call, with the call's place from 1, and returns the
	// items to add to the input after everything before it, such as messages queued while the
	// answer ran. An error it returns ends the answer.
	Before func(ctx context.Context, call int) ([]protocol.Item, error)
	// OnEvent is called with each streamed event of each model call, in order, once it is
	// folded, such as protocol.OutputTextDelta for the answer's text.
	OnEvent func(protocol.Event)
	// OnToolCall is called with each function call the model makes, before its policy check.
	OnToolCall func(protocol.FunctionCall)
	// OnToolResult is called with each function call and its output, once its tool has run or it
	// is denied, at its model call or, for a pending call, at Loop.Resume.
	OnToolResult func(protocol.FunctionCall, protocol.FunctionCallOutput)
	// OnWait is called when the model answers with no tool calls while background tasks run, with
	// the number running, before the loop waits.
	OnWait func(ctx context.Context, running int)
	// OnTaskEnd is called on a background task's goroutine once the task has ended and its items
	// wait for delivery, with the id of the call that started it and its items.
	OnTaskEnd func(callID string, items []protocol.Item)
	// OnTurn is called with each completed model call, once its tools have run, before the next
	// call, and with the turn of Loop.Resume's decided calls. An error it returns ends the answer.
	OnTurn func(ctx context.Context, turn Turn) error
}

// Run answers a session whose items are items, as Loop describes, and returns its Result: the last
// model call's response, the answer, and, when a call asks, the calls awaiting a decision, which
// Resume takes up. Each call's policy check sees the arguments after its tool's Normalize; a
// denied call's output is {"error": "..."}. It sends a tool call naming no tool of the Loop, or
// whose arguments aren't a JSON object, an error output, {"error": "..."}, as it does a call whose
// tool or Normalize returns an error, and the answer goes on; a call whose arguments aren't JSON
// at all keeps them, in its response's output and in its Turn, as a JSON string, so the session
// can be sent again. When a model call's calls ask, or a tool suspends its call, its allowed and
// denied calls still run, and the answer stops once its turn is reported to OnTurn. It returns an
// error matching ErrPending when items hold a function call with no output, ErrMaxCalls when the
// model still calls tools after MaxCalls calls, and an error when the policy fails, a call fails,
// its stream breaks, or its response is failed or incomplete; ErrMaxCalls also when the model
// answers with no tool calls at its last call while tasks run. A cancelled ctx stops the call, the
// tool, or the wait running and ends the answer with ctx's error, wrapped, even when a task ends or
// a wake comes as ctx ends; the model call it stopped is reported to no OnTurn. When the answer
// stops at an ask or a suspended call, it waits for its running tasks to end and returns their
// undelivered items in the Result's Ended; when it ends with an error, it cancels its running
// tasks. It returns only once every task has ended.
func (l Loop) Run(ctx context.Context, items []protocol.Item) (Result, error) {
	tools, specs := l.prepare()
	if p := Unanswered(items); len(p) > 0 {
		return Result{}, fmt.Errorf("%w: %d", ErrPending, len(p))
	}
	ctx, g := l.tasks(ctx)
	defer g.stop()
	return l.loop(ctx, g, tools, specs, slices.Clone(items))
}

// Resume continues a session Run stopped, whose items are items, the stopped turn's included,
// with one decision per pending call, a function call in items with no output. It checks each
// approved call against the Policy again, runs it unless the policy now denies it, sends a denied
// one {"error": "the person denied the call", "note": "..."}, the note absent when empty, and
// reports their outputs to OnTurn as a turn of Call 0, in the pending calls' order. When an
// approved call's tool suspends it again, Resume stops once that turn is reported and its tasks
// have ended, as Run does at a stop; otherwise it answers as Run does, its model calls numbered
// from 1, stopping again at the next ask. It returns an error matching ErrNothingPending when
// items hold no pending call, and ErrDecisions when decisions don't decide each pending call
// exactly once; both before running anything.
func (l Loop) Resume(ctx context.Context, items []protocol.Item, decisions []Decision) (Result, error) {
	tools, specs := l.prepare()
	calls := Unanswered(items)
	if len(calls) == 0 {
		return Result{}, ErrNothingPending
	}
	decided, err := match(calls, decisions)
	if err != nil {
		return Result{}, err
	}
	ctx, g := l.tasks(ctx)
	defer g.stop()
	input := slices.Clone(items)
	var turn Turn
	for _, fc := range calls {
		d := decided[fc.CallID]
		var out protocol.FunctionCallOutput
		if d.Approve {
			c, err := l.check(ctx, tools, fc)
			if err != nil {
				return Result{}, fmt.Errorf("agent: resume tool %s: %w", fc.Name, err)
			}
			if c.effect == Ask {
				c.effect = Allow
			}
			var suspended bool
			out, suspended = c.output(ctx, tools, fc)
			if err := ctx.Err(); err != nil {
				return Result{}, fmt.Errorf("agent: resume tool %s: %w", fc.Name, err)
			}
			if suspended {
				turn.Suspended = append(turn.Suspended, fc)
				continue
			}
		} else {
			out = protocol.FunctionCallOutput{CallID: fc.CallID, Output: personDenied(d.Note)}
		}
		if l.OnToolResult != nil {
			l.OnToolResult(fc, out)
		}
		turn.ToolOutputs = append(turn.ToolOutputs, out)
		input = append(input, out)
	}
	if l.OnTurn != nil {
		if err := l.OnTurn(ctx, turn); err != nil {
			return Result{}, fmt.Errorf("agent: resume's turn: %w", err)
		}
	}
	if len(turn.Suspended) > 0 {
		ended, err := g.settle(ctx)
		if err != nil {
			return Result{}, fmt.Errorf("agent: resume's tasks: %w", err)
		}
		return Result{Suspended: turn.Suspended, Ended: ended}, nil
	}
	return l.loop(ctx, g, tools, specs, input)
}

// Await continues a session whose items are items, and whose answer waits on background work
// rather than on the model: it calls start with a ctx Start takes, to start the answer's tasks,
// then waits for them as Run waits when the model answers with no tool calls. Once a task ends
// with items or a wake comes on Wake, it answers as Run does, its model calls numbered from 1.
// When its tasks end with no items and no wake comes, it returns an empty Result without calling
// the model. It returns an error matching ErrPending when items hold a function call with no
// output, start's error, wrapped, and ctx's error, wrapped, when ctx ends while it waits, even when
// a task ends or a wake comes as ctx ends; it returns only once every task has ended.
func (l Loop) Await(ctx context.Context, items []protocol.Item, start func(ctx context.Context) error) (Result, error) {
	tools, specs := l.prepare()
	if p := Unanswered(items); len(p) > 0 {
		return Result{}, fmt.Errorf("%w: %d", ErrPending, len(p))
	}
	ctx, g := l.tasks(ctx)
	defer g.stop()
	if err := start(ctx); err != nil {
		return Result{}, fmt.Errorf("agent: start the awaited tasks: %w", err)
	}
	woke, err := l.wait(ctx, g, 0)
	if err != nil {
		return Result{}, err
	}
	if !woke {
		return Result{}, nil
	}
	return l.loop(ctx, g, tools, specs, slices.Clone(items))
}

func (l Loop) prepare() (map[string]Tool, []protocol.FunctionTool) {
	switch {
	case l.Client == nil:
		panic("agent: Loop requires a Client")
	case l.Model == "":
		panic("agent: Loop requires a Model")
	case l.MaxCalls <= 0:
		panic("agent: Loop requires a positive MaxCalls")
	}
	tools := make(map[string]Tool, len(l.Tools))
	specs := make([]protocol.FunctionTool, 0, len(l.Tools))
	for _, t := range l.Tools {
		if t.Run == nil {
			panic(fmt.Sprintf("agent: Loop requires tool %q's Run", t.Name))
		}
		if t.Default != "" && !t.Default.Valid() {
			panic(fmt.Sprintf("agent: Loop requires tool %q's Default to be allow, deny, or ask", t.Name))
		}
		tools[t.Name] = t
		specs = append(specs, protocol.FunctionTool{Name: t.Name, Description: t.Description, Parameters: t.Parameters})
	}
	return tools, specs
}

func (l Loop) loop(ctx context.Context, g *tasks, tools map[string]Tool, specs []protocol.FunctionTool, input []protocol.Item) (Result, error) {
	for call := 1; ; call++ {
		if call > l.MaxCalls {
			return Result{}, fmt.Errorf("%w, %d", ErrMaxCalls, l.MaxCalls)
		}
		select {
		case <-l.Wake:
		default:
		}
		added := g.take()
		if l.Before != nil {
			before, err := l.Before(ctx, call)
			if err != nil {
				return Result{}, fmt.Errorf("agent: before model call %d: %w", call, err)
			}
			added = append(added, before...)
		}
		input = append(input, added...)
		start := time.Now()
		resp, err := l.generate(ctx, input, specs)
		if err != nil {
			return Result{}, fmt.Errorf("agent: model call %d: %w", call, err)
		}
		for i, item := range resp.Output {
			if fc, ok := item.(protocol.FunctionCall); ok && fc.Arguments != "" && !jsontext.Value(fc.Arguments).IsValid() {
				fc.Arguments = quote(fc.Arguments)
				resp.Output[i] = fc
			}
		}
		turn := Turn{Call: call, Input: added, Output: resp.Output, Usage: resp.Usage, Model: resp.Model, Took: time.Since(start)}
		input = append(input, resp.Output...)
		calls := 0
		for _, item := range resp.Output {
			fc, ok := item.(protocol.FunctionCall)
			if !ok {
				continue
			}
			calls++
			if l.OnToolCall != nil {
				l.OnToolCall(fc)
			}
			c, err := l.check(ctx, tools, fc)
			if err != nil {
				return Result{}, fmt.Errorf("agent: model call %d's tool %s: %w", call, fc.Name, err)
			}
			if c.effect == Ask {
				turn.Pending = append(turn.Pending, Pending{Call: fc, Arguments: c.args, Value: c.value})
				continue
			}
			out, suspended := c.output(ctx, tools, fc)
			if err := ctx.Err(); err != nil {
				return Result{}, fmt.Errorf("agent: model call %d's tool %s: %w", call, fc.Name, err)
			}
			if suspended {
				turn.Suspended = append(turn.Suspended, fc)
				continue
			}
			if l.OnToolResult != nil {
				l.OnToolResult(fc, out)
			}
			turn.ToolOutputs = append(turn.ToolOutputs, out)
			input = append(input, out)
		}
		if l.OnTurn != nil {
			if err := l.OnTurn(ctx, turn); err != nil {
				return Result{}, fmt.Errorf("agent: model call %d's turn: %w", call, err)
			}
		}
		if len(turn.Pending) > 0 || len(turn.Suspended) > 0 {
			ended, err := g.settle(ctx)
			if err != nil {
				return Result{}, fmt.Errorf("agent: model call %d's tasks: %w", call, err)
			}
			return Result{Response: resp, Pending: turn.Pending, Suspended: turn.Suspended, Ended: ended}, nil
		}
		if calls == 0 {
			woke, err := l.wait(ctx, g, call)
			if err != nil {
				return Result{}, err
			}
			if !woke {
				return Result{Response: resp}, nil
			}
		}
	}
}

type checked struct {
	effect Effect
	args   jsontext.Value
	value  string
	refuse string
}

func (l Loop) check(ctx context.Context, tools map[string]Tool, fc protocol.FunctionCall) (checked, error) {
	t, ok := tools[fc.Name]
	if !ok {
		names := slices.Sorted(maps.Keys(tools))
		return checked{refuse: fmt.Sprintf("unknown tool %q; the tools are %s", fc.Name, strings.Join(names, ", "))}, nil
	}
	args := jsontext.Value(fc.Arguments)
	if fc.Arguments == "" {
		args = jsontext.Value("{}")
	}
	if args.Kind() != jsontext.KindBeginObject {
		return checked{refuse: fmt.Sprintf("malformed arguments for tool %s: not a JSON object", fc.Name)}, nil
	}
	if t.Normalize != nil {
		normal, err := t.Normalize(ctx, args)
		if err != nil {
			return checked{refuse: err.Error()}, nil
		}
		if normal.Kind() != jsontext.KindBeginObject {
			return checked{refuse: fmt.Sprintf("malformed arguments for tool %s: not a JSON object", fc.Name)}, nil
		}
		args = normal
	}
	call := Call{Tool: t.Name, Key: t.Key, Arguments: args, Default: t.Default}
	if call.Default == "" {
		call.Default = Allow
	}
	c := checked{effect: call.Default, args: args}
	if t.Key != "" {
		c.value, _ = call.Value(t.Key)
	}
	if l.Policy != nil {
		effect, err := l.Policy.Decide(ctx, call)
		if err != nil {
			return checked{}, fmt.Errorf("policy: %w", err)
		}
		if !effect.Valid() {
			return checked{}, fmt.Errorf("policy: effect %q, not allow, deny, or ask", effect)
		}
		c.effect = effect
	}
	return c, nil
}

func (c checked) output(ctx context.Context, tools map[string]Tool, fc protocol.FunctionCall) (protocol.FunctionCallOutput, bool) {
	out := protocol.FunctionCallOutput{CallID: fc.CallID}
	switch {
	case c.refuse != "":
		out.Output = errorOutput(c.refuse)
	case c.effect == Deny:
		out.Output = errorOutput(fmt.Sprintf("the policy denies this call of tool %s", fc.Name))
	default:
		res, err := tools[fc.Name].Run(context.WithValue(ctx, callKey{}, fc.CallID), c.args)
		if errors.Is(err, ErrSuspend) {
			return protocol.FunctionCallOutput{}, true
		}
		if err != nil {
			res = errorOutput(err.Error())
		}
		out.Output = res
	}
	return out, false
}

// Unanswered returns the function calls in items that no output answers, in the order items hold
// them. An output answers the latest call before it with its call id that no output answered yet,
// so a call whose id the model reuses after an answered call of the same id is unanswered.
func Unanswered(items []protocol.Item) []protocol.FunctionCall {
	var calls []protocol.FunctionCall
	answered := map[int]bool{}
	open := map[string][]int{}
	for _, item := range items {
		switch v := item.(type) {
		case protocol.FunctionCall:
			open[v.CallID] = append(open[v.CallID], len(calls))
			calls = append(calls, v)
		case protocol.FunctionCallOutput:
			if waiting := open[v.CallID]; len(waiting) > 0 {
				answered[waiting[len(waiting)-1]] = true
				open[v.CallID] = waiting[:len(waiting)-1]
			}
		}
	}
	out := make([]protocol.FunctionCall, 0, len(calls)-len(answered))
	for i, fc := range calls {
		if !answered[i] {
			out = append(out, fc)
		}
	}
	return out
}

func match(calls []protocol.FunctionCall, decisions []Decision) (map[string]Decision, error) {
	open := make(map[string]bool, len(calls))
	for _, fc := range calls {
		open[fc.CallID] = true
	}
	decided := make(map[string]Decision, len(decisions))
	for _, d := range decisions {
		if !open[d.CallID] {
			return nil, fmt.Errorf("%w: call %q is not pending", ErrDecisions, d.CallID)
		}
		if _, ok := decided[d.CallID]; ok {
			return nil, fmt.Errorf("%w: call %q is decided twice", ErrDecisions, d.CallID)
		}
		decided[d.CallID] = d
	}
	for _, fc := range calls {
		if _, ok := decided[fc.CallID]; !ok {
			return nil, fmt.Errorf("%w: call %q is undecided", ErrDecisions, fc.CallID)
		}
	}
	return decided, nil
}

func (l Loop) generate(ctx context.Context, input []protocol.Item, specs []protocol.FunctionTool) (*protocol.Response, error) {
	req := &protocol.Request{Model: l.Model, Instructions: l.Instructions, Input: input, Tools: specs}
	var acc protocol.Accumulator
	for e, err := range l.Client.GenerateStream(ctx, req) {
		if err != nil {
			return nil, err
		}
		if err := acc.Add(e); err != nil {
			return nil, err
		}
		if l.OnEvent != nil {
			l.OnEvent(e)
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	resp := acc.Response()
	switch resp.Status {
	case protocol.StatusCompleted:
		return resp, nil
	case protocol.StatusFailed:
		if resp.Error != nil {
			return nil, fmt.Errorf("response failed: %s: %s", resp.Error.Code, resp.Error.Message)
		}
		return nil, errors.New("response failed")
	case protocol.StatusIncomplete:
		if resp.IncompleteDetails != nil {
			return nil, fmt.Errorf("response incomplete: %s", resp.IncompleteDetails.Reason)
		}
		return nil, errors.New("response incomplete")
	}
	return nil, fmt.Errorf("response ended in status %q", resp.Status)
}

func quote(s string) string {
	b, _ := json.Marshal(s, jsontext.AllowInvalidUTF8(true))
	return string(b)
}

func errorOutput(msg string) string {
	b, _ := json.Marshal(struct {
		Error string `json:"error"`
	}{msg}, jsontext.AllowInvalidUTF8(true))
	return string(b)
}

func personDenied(note string) string {
	b, _ := json.Marshal(struct {
		Error string `json:"error"`
		Note  string `json:"note,omitempty"`
	}{"the person denied the call", note}, jsontext.AllowInvalidUTF8(true))
	return string(b)
}
