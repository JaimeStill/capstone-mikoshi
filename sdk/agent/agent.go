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

// Tool is a function the model may call: its name, its description, the JSON Schema of its
// arguments, and the function that runs it. Run takes the call's arguments, a JSON object, and
// returns the output the model reads; an error Run returns is sent to the model as the call's
// output, in place of one, and the answer goes on.
type Tool struct {
	// Name is the name the model calls the tool by, 1 to 64 letters, digits, underscores, and
	// hyphens, unique among a Loop's tools.
	Name string
	// Description tells the model what the tool does and when to call it.
	Description string
	// Parameters is the JSON Schema object of the tool's arguments; empty declares none.
	Parameters jsontext.Value
	// Run runs one call of the tool with its arguments, a JSON object. It is required.
	Run func(ctx context.Context, args jsontext.Value) (string, error)
}

// Turn is one completed model call of an answer: the items added to the input before it, its
// output items, the outputs of the tools it called, in its calls' order, its usage, the model that
// served it, and how long the call took, from its request to its stream's end, the tools' runs
// not counted.
type Turn struct {
	// Call is the model call's place in its answer, from 1.
	Call int
	// Input holds the items Loop.Before added ahead of the call, in order.
	Input []protocol.Item
	// Output holds the model's output items, in order.
	Output []protocol.Item
	// ToolOutputs holds one output for each function call in Output, in the calls' order.
	ToolOutputs []protocol.FunctionCallOutput
	// Usage counts the call's tokens.
	Usage protocol.Usage
	// Model is the model that answered, as the endpoint reports it.
	Model string
	// Took is how long the model call took.
	Took time.Duration
}

// Items returns the turn's items in the order a session holds them: Input, then Output, then
// ToolOutputs.
func (t Turn) Items() []protocol.Item {
	items := make([]protocol.Item, 0, len(t.Input)+len(t.Output)+len(t.ToolOutputs))
	items = append(items, t.Input...)
	items = append(items, t.Output...)
	for _, o := range t.ToolOutputs {
		items = append(items, o)
	}
	return items
}

// Store holds sessions' items: Items returns a session's items in order, the items of each turn
// Append has added, and Append adds a turn to the session's end.
type Store interface {
	// Items returns the session's items, oldest first.
	Items(ctx context.Context, session string) ([]protocol.Item, error)
	// Append adds turn's items to the session's end.
	Append(ctx context.Context, session string, turn Turn) error
}

// Loop answers a session: it calls the model with the session's items, runs the tools the model
// calls, and calls the model again with their outputs, until the model answers with no tool
// calls. Client, Model, and a positive MaxCalls are required; every other field's zero value
// leaves its part out.
type Loop struct {
	// Client sends the model calls. It is required.
	Client *ai.Client
	// Model names the model to call. It is required.
	Model string
	// Instructions is the system prompt, sent with every model call.
	Instructions string
	// Tools are the tools the model may call.
	Tools []Tool
	// MaxCalls is the most model calls one answer makes. It is required to be positive.
	MaxCalls int
	// Before is called ahead of each model call, with the call's place from 1, and returns the
	// items to add to the input after everything before it, such as messages queued while the
	// answer ran. An error it returns ends the answer.
	Before func(ctx context.Context, call int) ([]protocol.Item, error)
	// OnEvent is called with each streamed event of each model call, in order, once it is
	// folded, such as protocol.OutputTextDelta for the answer's text.
	OnEvent func(protocol.Event)
	// OnToolCall is called with each function call, before its tool runs.
	OnToolCall func(protocol.FunctionCall)
	// OnToolResult is called with each function call and its output, once its tool has run.
	OnToolResult func(protocol.FunctionCall, protocol.FunctionCallOutput)
	// OnTurn is called with each completed model call, once its tools have run, before the next
	// call. An error it returns ends the answer.
	OnTurn func(ctx context.Context, turn Turn) error
}

// Run answers a session whose items are items, as Loop describes, and returns the last model
// call's response, the answer. It sends a tool call naming no tool of the Loop, or whose arguments
// aren't a JSON object, an error output, {"error": "..."}, as it does a call whose tool returns an
// error, and the answer goes on; a call whose arguments aren't JSON at all keeps them, in its
// response's output and in its Turn, as a JSON string, so the session can be sent again. It ends
// with an error matching ErrMaxCalls when the model still calls tools after MaxCalls calls, and
// with an error when a call fails, its stream breaks, or its response is failed or incomplete. A
// cancelled ctx stops the call or the tool running and ends the answer with ctx's error, wrapped;
// the model call it stopped is reported to no OnTurn.
func (l Loop) Run(ctx context.Context, items []protocol.Item) (*protocol.Response, error) {
	switch {
	case l.Client == nil:
		panic("agent: Loop.Run requires a Client")
	case l.Model == "":
		panic("agent: Loop.Run requires a Model")
	case l.MaxCalls <= 0:
		panic("agent: Loop.Run requires a positive MaxCalls")
	}
	tools := make(map[string]Tool, len(l.Tools))
	specs := make([]protocol.FunctionTool, 0, len(l.Tools))
	for _, t := range l.Tools {
		if t.Run == nil {
			panic(fmt.Sprintf("agent: Loop.Run requires tool %q's Run", t.Name))
		}
		tools[t.Name] = t
		specs = append(specs, protocol.FunctionTool{Name: t.Name, Description: t.Description, Parameters: t.Parameters})
	}
	input := slices.Clone(items)
	for call := 1; ; call++ {
		if call > l.MaxCalls {
			return nil, fmt.Errorf("%w, %d", ErrMaxCalls, l.MaxCalls)
		}
		var added []protocol.Item
		if l.Before != nil {
			var err error
			if added, err = l.Before(ctx, call); err != nil {
				return nil, fmt.Errorf("agent: before model call %d: %w", call, err)
			}
			input = append(input, added...)
		}
		start := time.Now()
		resp, err := l.generate(ctx, input, specs)
		if err != nil {
			return nil, fmt.Errorf("agent: model call %d: %w", call, err)
		}
		for i, item := range resp.Output {
			if fc, ok := item.(protocol.FunctionCall); ok && fc.Arguments != "" && !jsontext.Value(fc.Arguments).IsValid() {
				fc.Arguments = quote(fc.Arguments)
				resp.Output[i] = fc
			}
		}
		turn := Turn{Call: call, Input: added, Output: resp.Output, Usage: resp.Usage, Model: resp.Model, Took: time.Since(start)}
		input = append(input, resp.Output...)
		for _, item := range resp.Output {
			fc, ok := item.(protocol.FunctionCall)
			if !ok {
				continue
			}
			if l.OnToolCall != nil {
				l.OnToolCall(fc)
			}
			out := protocol.FunctionCallOutput{CallID: fc.CallID, Output: runTool(ctx, tools, fc)}
			if err := ctx.Err(); err != nil {
				return nil, fmt.Errorf("agent: model call %d's tool %s: %w", call, fc.Name, err)
			}
			if l.OnToolResult != nil {
				l.OnToolResult(fc, out)
			}
			turn.ToolOutputs = append(turn.ToolOutputs, out)
			input = append(input, out)
		}
		if l.OnTurn != nil {
			if err := l.OnTurn(ctx, turn); err != nil {
				return nil, fmt.Errorf("agent: model call %d's turn: %w", call, err)
			}
		}
		if len(turn.ToolOutputs) == 0 {
			return resp, nil
		}
	}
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

func runTool(ctx context.Context, tools map[string]Tool, fc protocol.FunctionCall) string {
	t, ok := tools[fc.Name]
	if !ok {
		names := slices.Sorted(maps.Keys(tools))
		return errorOutput(fmt.Sprintf("unknown tool %q; the tools are %s", fc.Name, strings.Join(names, ", ")))
	}
	args := jsontext.Value(fc.Arguments)
	if fc.Arguments == "" {
		args = jsontext.Value("{}")
	}
	if args.Kind() != jsontext.KindBeginObject {
		return errorOutput(fmt.Sprintf("malformed arguments for tool %s: not a JSON object", fc.Name))
	}
	out, err := t.Run(ctx, args)
	if err != nil {
		return errorOutput(err.Error())
	}
	return out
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
