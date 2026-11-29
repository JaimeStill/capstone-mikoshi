package chattest

import (
	"database/sql/driver"

	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

// RuleA and RuleC are rule ids; TargetID is the context a bound analysis
// targets, and ChildID the child session it runs in.
const (
	RuleA    = "0190a5d1-7a2b-7c3d-8e4f-0000000000f1"
	RuleC    = "0190a5d1-7a2b-7c3d-8e4f-0000000000f3"
	TargetID = "0190a5d1-7a2b-7c3d-8e4f-0000000000c9"
	ChildID  = "0190a5d1-7a2b-7c3d-8e4f-0000000000a9"
)

// InteractionID is the id of [Asked].
const InteractionID = "0190a5d1-7a2b-7c3d-8e4f-0000000000b1"

// Asked is a pending read of [ItemID].
var Asked = chat.Interaction{ID: InteractionID, CallID: "c1", Name: "read", Arguments: `{"item_id":"` + ItemID + `"}`}

// Affected is an exec's response that affected n rows.
func Affected(n int64) sqltest.Response { return sqltest.Response{Affected: n} }

// EventWritten is the response to an outbox insert.
func EventWritten() sqltest.Response { return sqltest.Response{Affected: 1} }

// SessionColumns are the columns of a session row.
var SessionColumns = []string{"id", "context_id", "saved", "created_at", "active_at"}

// SessionRows is one unsaved session row in [ContextID] per id.
func SessionRows(ids ...string) sqltest.Response {
	r := sqltest.Response{Columns: SessionColumns}
	for _, id := range ids {
		r.Rows = append(r.Rows, []driver.Value{id, ContextID, false, Stamp, Stamp})
	}
	return r
}

// TurnRows is one turn row per items, a JSON array of a turn's items,
// numbered from 1.
func TurnRows(items ...string) sqltest.Response {
	r := sqltest.Response{Columns: []string{"seq", "items", "created_at"}}
	for i, raw := range items {
		r.Rows = append(r.Rows, []driver.Value{int64(i + 1), []byte(raw), Stamp})
	}
	return r
}

// PendingRows is one pending interaction row of [SessionID] in
// [ContextID] per pending.
func PendingRows(pending ...chat.Interaction) sqltest.Response {
	r := sqltest.Response{Columns: []string{"id", "call_id", "name", "arguments", "session_id", "context_id"}}
	for _, p := range pending {
		r.Rows = append(r.Rows, []driver.Value{p.ID, p.CallID, p.Name, p.Arguments, SessionID, ContextID})
	}
	return r
}

// StepRule is one row of the walk from a context up to the root that
// reads the rules on the way: the step's context and depth, and the rule
// it holds, if ID is set.
type StepRule struct {
	Context  string
	Depth    int64
	ID       string
	Tool     string
	Argument string
	Values   string
	Effect   agent.Effect
}

// PathRows is the rules walk's response of rules, or with none given, of
// [ContextID] under the root with no rule on either.
func PathRows(rules ...StepRule) sqltest.Response {
	r := sqltest.Response{Columns: []string{"context_id", "depth", "id", "tool", "argument", "argument_values", "effect", "created_at"}}
	if len(rules) == 0 {
		rules = []StepRule{{Context: ContextID}, {Context: contexts.Root, Depth: 1}}
	}
	for _, s := range rules {
		if s.ID == "" {
			r.Rows = append(r.Rows, []driver.Value{s.Context, s.Depth, nil, nil, nil, nil, nil, nil})
			continue
		}
		var argument, values driver.Value
		if s.Argument != "" {
			argument, values = s.Argument, []byte(s.Values)
		}
		r.Rows = append(r.Rows, []driver.Value{s.Context, s.Depth, s.ID, s.Tool, argument, values, string(s.Effect), Stamp})
	}
	return r
}

// RuleRows is one rule row of [ContextID]; an empty argument is a rule
// over every call of the tool.
func RuleRows(id, tool, argument, values string, effect agent.Effect) sqltest.Response {
	var arg, vals driver.Value
	if argument != "" {
		arg, vals = argument, []byte(values)
	}
	return sqltest.Response{
		Columns: []string{"id", "context_id", "tool", "argument", "argument_values", "effect", "created_at"},
		Rows:    [][]driver.Value{{id, ContextID, tool, arg, vals, string(effect), Stamp}},
	}
}
