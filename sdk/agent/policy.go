package agent

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"slices"
)

// Effect is what a policy decides for a tool call: Allow runs it, Deny sends the model an error
// output in place of running it, and Ask stops the answer until a person decides it.
type Effect string

const (
	// Allow runs the call.
	Allow Effect = "allow"
	// Deny refuses the call, sending the model an error output.
	Deny Effect = "deny"
	// Ask stops the answer until a person approves or denies the call.
	Ask Effect = "ask"
)

// Valid reports whether e is Allow, Deny, or Ask.
func (e Effect) Valid() bool {
	return e == Allow || e == Deny || e == Ask
}

// Call is a tool call as a Policy sees it: the tool's name, its permission key, the call's
// arguments after the tool's Normalize, and the tool's default effect.
type Call struct {
	// Tool names the called tool.
	Tool string
	// Key is the tool's permission key, the argument a rule on the whole call names; empty when
	// the tool declares none.
	Key string
	// Arguments is the call's JSON object of arguments, after the tool's Normalize.
	Arguments jsontext.Value
	// Default is the tool's default effect, Allow when the tool declares none.
	Default Effect
}

// Value returns the call's value of the argument named name: a JSON string's text, or any other
// JSON value's text as the arguments hold it; ok is false when the arguments have no such
// argument.
func (c Call) Value(name string) (value string, ok bool) {
	return argument(c.Arguments, name)
}

// Policy decides each tool call's effect. A Loop consults it for every call the model makes, and
// again for each approved call at Resume, so a deny added since the stop wins.
type Policy interface {
	// Decide returns the call's effect. An error it returns ends the answer.
	Decide(ctx context.Context, call Call) (Effect, error)
}

// PolicyFunc is a function that is a Policy.
type PolicyFunc func(ctx context.Context, call Call) (Effect, error)

// Decide returns f(ctx, call).
func (f PolicyFunc) Decide(ctx context.Context, call Call) (Effect, error) {
	return f(ctx, call)
}

// Rule sets the effect of a tool's calls: every call of Tool when Argument is empty, or the calls
// whose Argument is one of Values.
type Rule struct {
	// Tool names the tool the rule applies to.
	Tool string
	// Argument names the argument the rule matches; empty matches every call of the tool.
	Argument string
	// Values are the argument's values the rule matches, compared as Call.Value returns them.
	Values []string
	// Effect is the effect of a call the rule matches.
	Effect Effect
}

// Matches reports whether the rule applies to call.
func (r Rule) Matches(call Call) bool {
	if r.Tool != call.Tool {
		return false
	}
	if r.Argument == "" {
		return true
	}
	v, ok := call.Value(r.Argument)
	return ok && slices.Contains(r.Values, v)
}

// Rules is a rule set and a Policy: of the rules matching a call, a deny wins; otherwise the most
// specific rules decide, a rule on an argument and its values more specific than a rule on every
// call of its tool, an ask among them winning over an allow; and a call no rule matches takes its
// tool's default.
type Rules []Rule

// Decide returns the effect the rules give call. A rule whose Effect is not Allow, Deny, or Ask is
// an error.
func (rs Rules) Decide(_ context.Context, call Call) (Effect, error) {
	specific := -1
	var ask, allow bool
	for _, r := range rs {
		if !r.Effect.Valid() {
			return "", fmt.Errorf("agent: rule on tool %s has effect %q, not allow, deny, or ask", r.Tool, r.Effect)
		}
		if !r.Matches(call) {
			continue
		}
		if r.Effect == Deny {
			return Deny, nil
		}
		level := 0
		if r.Argument != "" {
			level = 1
		}
		if level < specific {
			continue
		}
		if level > specific {
			specific, ask, allow = level, false, false
		}
		switch r.Effect {
		case Ask:
			ask = true
		case Allow:
			allow = true
		}
	}
	switch {
	case ask:
		return Ask, nil
	case allow:
		return Allow, nil
	case call.Default == "":
		return Allow, nil
	}
	return call.Default, nil
}

func argument(args jsontext.Value, name string) (string, bool) {
	var fields map[string]jsontext.Value
	if err := json.Unmarshal(args, &fields); err != nil {
		return "", false
	}
	v, ok := fields[name]
	if !ok {
		return "", false
	}
	if v.Kind() == jsontext.KindString {
		var s string
		if err := json.Unmarshal(v, &s); err == nil {
			return s, true
		}
	}
	v = v.Clone()
	if err := v.Compact(); err != nil {
		return "", false
	}
	return string(v), true
}
