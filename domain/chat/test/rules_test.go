package chat_test

import (
	"context"
	"encoding/json/jsontext"
	"errors"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat/internal/chattest"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/internal/outboxtest"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const (
	parentID = "0190a5d1-7a2b-7c3d-8e4f-0000000000c2"
	ruleB    = "0190a5d1-7a2b-7c3d-8e4f-0000000000f2"
)

func TestService_RulesReadsTheContextsAndItsAncestorsRulesByOneWalk(t *testing.T) {
	s, rec := chattest.Service(t, chattest.PathRows(
		chattest.StepRule{Context: chattest.ContextID, ID: chattest.RuleA, Tool: "read", Argument: "item_id", Values: `["x","y"]`, Effect: agent.Deny},
		chattest.StepRule{Context: parentID, Depth: 1},
		chattest.StepRule{Context: contexts.Root, Depth: 2, ID: ruleB, Tool: "search", Effect: agent.Allow},
	))
	got, err := s.Rules(t.Context(), chattest.ContextID)
	if err != nil {
		t.Fatal(err)
	}
	want := chat.ContextRules{
		Rules:     []chat.Rule{{ID: chattest.RuleA, ContextID: chattest.ContextID, Tool: "read", Argument: "item_id", Values: []string{"x", "y"}, Effect: agent.Deny, CreatedAt: chattest.Stamp}},
		Inherited: []chat.Rule{{ID: ruleB, ContextID: contexts.Root, Tool: "search", Effect: agent.Allow, CreatedAt: chattest.Stamp}},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("rules = %+v, want %+v", got, want)
	}
	calls := rec.Calls()
	if len(calls) != 1 || !strings.HasPrefix(calls[0].SQL, "WITH RECURSIVE up") || calls[0].Args[0] != chattest.ContextID {
		t.Errorf("calls = %+v, want the one walk up from the context", calls)
	}
}

func TestService_RulesOfAContextWithNoneAreEmptyLists(t *testing.T) {
	s, _ := chattest.Service(t, chattest.PathRows())
	got, err := s.Rules(t.Context(), chattest.ContextID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Rules == nil || got.Inherited == nil || len(got.Rules)+len(got.Inherited) != 0 {
		t.Errorf("rules = %+v, want two empty lists", got)
	}
}

func TestService_RulesOfAnUnknownContextIsErrContextNotFound(t *testing.T) {
	s, _ := chattest.Service(t, sqltest.Response{Columns: []string{"context_id"}})
	if _, err := s.Rules(t.Context(), chattest.ContextID); !errors.Is(err, chat.ErrContextNotFound) {
		t.Errorf("Rules = %v, want ErrContextNotFound", err)
	}
}

func TestService_AddRuleInsertsItAndEmitsRuleAddedInItsTransaction(t *testing.T) {
	s, rec := chattest.Service(t, chattest.RuleRows(chattest.RuleA, "read", "item_id", `["x"]`, agent.Ask), chattest.EventWritten())
	ctx := web.WithRequestID(context.Background(), chattest.RequestID)
	got, err := s.AddRule(ctx, chattest.ContextID, chat.CreateRule{Tool: "read", Argument: "item_id", Values: []string{"x"}, Effect: agent.Ask})
	if err != nil {
		t.Fatal(err)
	}
	want := chat.Rule{ID: chattest.RuleA, ContextID: chattest.ContextID, Tool: "read", Argument: "item_id", Values: []string{"x"}, Effect: agent.Ask, CreatedAt: chattest.Stamp}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("rule = %+v, want %+v", got, want)
	}
	chattest.SameOps(t, rec, begin, q, x, commit)
	insert := chattest.CallsTo(rec, "INSERT INTO chat_rule")
	if len(insert) != 1 {
		t.Fatalf("inserts = %+v, want one", insert)
	}
	if a := insert[0].Args; a[1] != chattest.ContextID || a[2] != "read" || a[3] != "item_id" || a[4] != `["x"]` || a[5] != "ask" {
		t.Errorf("insert args = %v, want the context, tool, argument, values, and effect", a)
	}
	events := outboxtest.Committed(t, rec)
	if len(events) != 1 {
		t.Fatalf("events committed = %d, want 1", len(events))
	}
	outboxtest.Want(t, events[0], "mikoshi.chat.rule.added", chattest.ContextID, chattest.RequestID, map[string]any{
		"id": chattest.RuleA, "context_id": chattest.ContextID, "tool": "read", "argument": "item_id", "values": []string{"x"}, "effect": "ask",
	})
}

func TestService_AddRuleOnAWholeToolStoresNoArgument(t *testing.T) {
	s, rec := chattest.Service(t, chattest.RuleRows(chattest.RuleA, "extract", "", "", agent.Deny), chattest.EventWritten())
	got, err := s.AddRule(t.Context(), chattest.ContextID, chat.CreateRule{Tool: "extract", Effect: agent.Deny})
	if err != nil {
		t.Fatal(err)
	}
	if got.Argument != "" || got.Values != nil || got.Effect != agent.Deny {
		t.Errorf("rule = %+v, want a deny on every call of extract", got)
	}
	if a := chattest.CallsTo(rec, "INSERT INTO chat_rule")[0].Args; a[3] != nil || a[4] != nil {
		t.Errorf("insert args = %v, want a NULL argument and values", a)
	}
}

func TestService_AddRuleRefusals(t *testing.T) {
	cases := []struct {
		name string
		rule chat.CreateRule
		want string
	}{
		{"an unknown tool", chat.CreateRule{Tool: "shell", Effect: agent.Allow}, "unknown tool"},
		{"an argument the tool does not declare", chat.CreateRule{Tool: "search", Argument: "item_id", Values: []string{"x"}, Effect: agent.Allow}, "declares no such argument"},
		{"an unknown effect", chat.CreateRule{Tool: "search", Effect: "maybe"}, "allow, deny, or ask"},
		{"no effect", chat.CreateRule{Tool: "search"}, "allow, deny, or ask"},
		{"an argument with no values", chat.CreateRule{Tool: "read", Argument: "item_id", Effect: agent.Deny}, "at least one value"},
		{"values without an argument", chat.CreateRule{Tool: "read", Values: []string{"x"}, Effect: agent.Deny}, "without an argument"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s, rec := chattest.Service(t)
			_, err := s.AddRule(t.Context(), chattest.ContextID, c.rule)
			if !errors.Is(err, chat.ErrValidation) || !strings.Contains(err.Error(), c.want) || !strings.Contains(err.Error(), `tool "`+c.rule.Tool+`"`) {
				t.Errorf("AddRule = %v, want ErrValidation naming the rule and %q", err, c.want)
			}
			chattest.SameOps(t, rec)
		})
	}
}

func TestService_AddRuleUnderAnUnknownContextIsErrContextNotFoundAndEmitsNothing(t *testing.T) {
	s, rec := chattest.Service(t, foreignKey("fk_chat_rule_context"))
	if _, err := s.AddRule(t.Context(), chattest.ContextID, chat.CreateRule{Tool: "list", Effect: agent.Deny}); !errors.Is(err, chat.ErrContextNotFound) {
		t.Errorf("AddRule = %v, want ErrContextNotFound", err)
	}
	chattest.SameOps(t, rec, begin, q, rollback)
	outboxtest.NoneCommitted(t, rec)
}

func TestService_RemoveRuleDeletesItAndEmitsRuleRemovedInItsTransaction(t *testing.T) {
	s, rec := chattest.Service(t, chattest.RuleRows(chattest.RuleA, "list", "", "", agent.Deny), chattest.Affected(1), chattest.EventWritten())
	ctx := web.WithRequestID(context.Background(), chattest.RequestID)
	if err := s.RemoveRule(ctx, chattest.ContextID, chattest.RuleA); err != nil {
		t.Fatal(err)
	}
	chattest.SameOps(t, rec, begin, q, x, x, commit)
	del := chattest.CallsTo(rec, "DELETE FROM chat_rule")
	if len(del) != 1 || del[0].Args[0] != chattest.RuleA || del[0].Args[1] != chattest.ContextID {
		t.Errorf("delete = %+v, want the rule of the context", del)
	}
	events := outboxtest.Committed(t, rec)
	if len(events) != 1 {
		t.Fatalf("events committed = %d, want 1", len(events))
	}
	outboxtest.Want(t, events[0], "mikoshi.chat.rule.removed", chattest.ContextID, chattest.RequestID, map[string]any{
		"id": chattest.RuleA, "context_id": chattest.ContextID, "tool": "list", "effect": "deny",
	})
}

func TestService_RemoveRuleOfAnUnknownRuleIsErrRuleNotFoundAndEmitsNothing(t *testing.T) {
	s, rec := chattest.Service(t, none())
	if err := s.RemoveRule(t.Context(), chattest.ContextID, chattest.RuleA); !errors.Is(err, chat.ErrRuleNotFound) {
		t.Errorf("RemoveRule = %v, want ErrRuleNotFound", err)
	}
	chattest.SameOps(t, rec, begin, q, rollback)
	outboxtest.NoneCommitted(t, rec)
}

func TestService_RulesRefuseMalformedIDs(t *testing.T) {
	s, rec := chattest.Service(t)
	ctx := t.Context()
	checks := map[string]error{}
	_, checks["Rules"] = s.Rules(ctx, "x")
	_, checks["AddRule"] = s.AddRule(ctx, "x", chat.CreateRule{Tool: "list", Effect: agent.Allow})
	checks["RemoveRule context"] = s.RemoveRule(ctx, "x", chattest.RuleA)
	checks["RemoveRule rule"] = s.RemoveRule(ctx, chattest.ContextID, "x")
	for name, err := range checks {
		if !errors.Is(err, chat.ErrValidation) {
			t.Errorf("%s = %v, want ErrValidation", name, err)
		}
	}
	chattest.SameOps(t, rec)
}

func readCall(item string) agent.Call {
	return agent.Call{Tool: "read", Arguments: jsontext.Value(`{"item_id":"` + item + `"}`), Default: agent.Allow}
}

func TestService_PolicyComposesThePathsRules(t *testing.T) {
	cases := []struct {
		name string
		path []chattest.StepRule
		call agent.Call
		want agent.Effect
	}{
		{"no rules takes the tool's default", nil, agent.Call{Tool: "read", Default: agent.Ask}, agent.Ask},
		{"no rules and no default allows", nil, agent.Call{Tool: "read"}, agent.Allow},
		{"a deny at an ancestor beats a nearer allow", []chattest.StepRule{
			{Context: chattest.ContextID, ID: chattest.RuleA, Tool: "read", Effect: agent.Allow},
			{Context: parentID, Depth: 1},
			{Context: contexts.Root, Depth: 2, ID: ruleB, Tool: "read", Argument: "item_id", Values: `["x"]`, Effect: agent.Deny},
		}, readCall("x"), agent.Deny},
		{"the nearest allow beats an ancestor's ask", []chattest.StepRule{
			{Context: chattest.ContextID},
			{Context: parentID, Depth: 1, ID: chattest.RuleA, Tool: "read", Effect: agent.Allow},
			{Context: contexts.Root, Depth: 2, ID: ruleB, Tool: "read", Effect: agent.Ask},
		}, readCall("x"), agent.Allow},
		{"the nearest ask beats an ancestor's allow", []chattest.StepRule{
			{Context: chattest.ContextID, ID: chattest.RuleA, Tool: "read", Argument: "item_id", Values: `["x"]`, Effect: agent.Ask},
			{Context: contexts.Root, Depth: 1, ID: ruleB, Tool: "read", Effect: agent.Allow},
		}, readCall("x"), agent.Ask},
		{"an ask beats an allow in the same context", []chattest.StepRule{
			{Context: chattest.ContextID, ID: chattest.RuleA, Tool: "read", Effect: agent.Allow},
			{Context: chattest.ContextID, ID: chattest.RuleC, Tool: "read", Argument: "item_id", Values: `["x"]`, Effect: agent.Ask},
			{Context: contexts.Root, Depth: 1},
		}, readCall("x"), agent.Ask},
		{"a keyed allow beats a whole-tool ask in the same context", []chattest.StepRule{
			{Context: chattest.ContextID, ID: chattest.RuleA, Tool: "read", Effect: agent.Ask},
			{Context: chattest.ContextID, ID: chattest.RuleC, Tool: "read", Argument: "item_id", Values: `["x"]`, Effect: agent.Allow},
			{Context: contexts.Root, Depth: 1},
		}, readCall("x"), agent.Allow},
		{"an ask beats an allow of equal specificity in the same context", []chattest.StepRule{
			{Context: chattest.ContextID, ID: chattest.RuleA, Tool: "read", Effect: agent.Ask},
			{Context: chattest.ContextID, ID: chattest.RuleC, Tool: "read", Effect: agent.Allow},
			{Context: contexts.Root, Depth: 1},
		}, readCall("x"), agent.Ask},
		{"a keyed allow does not reach past the nearest context", []chattest.StepRule{
			{Context: chattest.ContextID, ID: chattest.RuleA, Tool: "read", Effect: agent.Ask},
			{Context: contexts.Root, Depth: 1, ID: ruleB, Tool: "read", Argument: "item_id", Values: `["x"]`, Effect: agent.Allow},
		}, readCall("x"), agent.Ask},
		{"a rule whose values miss the call does not decide it", []chattest.StepRule{
			{Context: chattest.ContextID, ID: chattest.RuleA, Tool: "read", Argument: "item_id", Values: `["y"]`, Effect: agent.Deny},
			{Context: contexts.Root, Depth: 1, ID: ruleB, Tool: "read", Effect: agent.Ask},
		}, readCall("x"), agent.Ask},
		{"a rule on another tool does not decide the call", []chattest.StepRule{
			{Context: chattest.ContextID, ID: chattest.RuleA, Tool: "search", Effect: agent.Deny},
			{Context: contexts.Root, Depth: 1},
		}, readCall("x"), agent.Allow},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s, rec := chattest.Service(t, chattest.PathRows(c.path...))
			got, err := s.Policy(chattest.ContextID).Decide(t.Context(), c.call)
			if err != nil {
				t.Fatal(err)
			}
			if got != c.want {
				t.Errorf("effect = %q, want %q", got, c.want)
			}
			if calls := rec.Calls(); len(calls) != 1 || calls[0].Args[0] != chattest.ContextID {
				t.Errorf("calls = %+v, want one walk up from the session's context", calls)
			}
		})
	}
}

func TestService_PolicyEndsTheAnswerWhenTheWalkFails(t *testing.T) {
	s, _ := chattest.Service(t, sqltest.Response{Err: errors.New("disk gone")})
	if _, err := s.Policy(chattest.ContextID).Decide(t.Context(), readCall("x")); err == nil {
		t.Error("Decide = nil, want the walk's error")
	}
}

func TestAnswer_ADeniedToolReadsThePolicyError(t *testing.T) {
	opts := chattest.AgentPolicy(t, 4,
		chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "search", Args: `{"query":"harbor"}`}),
		chattest.TextReply(t, "Searching is not allowed here."),
	)
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		chattest.Begun(), chattest.Read(),
		chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)),
		[]sqltest.Response{chattest.PathRows(
			chattest.StepRule{Context: chattest.ContextID, ID: chattest.RuleA, Tool: "search", Effect: agent.Allow},
			chattest.StepRule{Context: contexts.Root, Depth: 1, ID: ruleB, Tool: "search", Effect: agent.Deny},
		)},
		chattest.Committed(chattest.Queued(chattest.OwnID, chattest.Question)),
		chattest.Claimed(), chattest.Committed(),
		chattest.Released(),
	)...)
	events, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventMessageStarted, chat.EventToolCall, chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := events[2].Data.(chat.ToolResult); got.CallID != "c1" || !strings.Contains(got.Output, `"error"`) || !strings.Contains(got.Output, "policy denies") {
		t.Errorf("tool_result = %+v, want the policy's error output", got)
	}
	if got := chattest.CallsTo(rec, "WITH RECURSIVE down"); len(got) != 0 {
		t.Errorf("subtree walks = %d, want none: the denied search never runs", len(got))
	}
}

const rulesPath = "/contexts/" + chattest.ContextID + "/rules"

func TestRoutes_RulesReadAddAndRemove(t *testing.T) {
	h, _ := chattest.Routes(t,
		chattest.PathRows(chattest.StepRule{Context: chattest.ContextID}, chattest.StepRule{Context: contexts.Root, Depth: 1, ID: ruleB, Tool: "search", Effect: agent.Allow}),
		chattest.RuleRows(chattest.RuleA, "read", "item_id", `["x"]`, agent.Deny), chattest.EventWritten(),
		chattest.RuleRows(chattest.RuleA, "read", "item_id", `["x"]`, agent.Deny), chattest.Affected(1), chattest.EventWritten(),
	)
	res := serve(h, http.MethodGet, rulesPath)
	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `"rules":[]`) || !strings.Contains(res.Body.String(), `"inherited":[{"id":"`+ruleB+`","context_id":"`+contexts.Root+`"`) {
		t.Errorf("read = %d %s, want no own rules and the root's as inherited", res.Code, res.Body)
	}
	res = chattest.ServeBody(h, http.MethodPost, rulesPath, `{"tool":"read","argument":"item_id","values":["x"],"effect":"deny"}`)
	if res.Code != http.StatusCreated || res.Header().Get("Location") != rulesPath+"/"+chattest.RuleA || !strings.Contains(res.Body.String(), `"id":"`+chattest.RuleA+`"`) {
		t.Errorf("add = %d %s at %q, want 201 with the rule at its Location", res.Code, res.Body, res.Header().Get("Location"))
	}
	if res := serve(h, http.MethodDelete, rulesPath+"/"+chattest.RuleA); res.Code != http.StatusNoContent {
		t.Errorf("remove = %d %s, want 204", res.Code, res.Body)
	}
}

func TestRoutes_RuleRefusals(t *testing.T) {
	cases := []struct {
		name, method, path, body string
		responses                []sqltest.Response
		status                   int
		detail                   string
	}{
		{"an unknown tool", http.MethodPost, rulesPath, `{"tool":"shell","effect":"allow"}`, nil, http.StatusBadRequest, `tool \"shell\"`},
		{"an undeclared argument", http.MethodPost, rulesPath, `{"tool":"list","argument":"query","values":["x"],"effect":"allow"}`, nil, http.StatusBadRequest, `argument \"query\"`},
		{"an unknown effect", http.MethodPost, rulesPath, `{"tool":"list","effect":"never"}`, nil, http.StatusBadRequest, `effect \"never\"`},
		{"no values", http.MethodPost, rulesPath, `{"tool":"read","argument":"item_id","values":[],"effect":"deny"}`, nil, http.StatusBadRequest, "at least one value"},
		{"a malformed context id", http.MethodGet, "/contexts/x/rules", "", nil, http.StatusBadRequest, ""},
		{"a malformed rule id", http.MethodDelete, rulesPath + "/x", "", nil, http.StatusBadRequest, ""},
		{"an unknown context's read", http.MethodGet, rulesPath, "", []sqltest.Response{{Columns: []string{"context_id"}}}, http.StatusNotFound, chat.ErrContextNotFound.Error()},
		{"an unknown context's add", http.MethodPost, rulesPath, `{"tool":"list","effect":"deny"}`, []sqltest.Response{foreignKey("fk_chat_rule_context")}, http.StatusNotFound, chat.ErrContextNotFound.Error()},
		{"an unknown rule", http.MethodDelete, rulesPath + "/" + chattest.RuleA, "", []sqltest.Response{none()}, http.StatusNotFound, chat.ErrRuleNotFound.Error()},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h, _ := chattest.Routes(t, c.responses...)
			res := chattest.ServeBody(h, c.method, c.path, c.body)
			if res.Code != c.status || !strings.Contains(res.Body.String(), c.detail) {
				t.Errorf("status = %d (body %s), want %d with %q", res.Code, res.Body, c.status, c.detail)
			}
		})
	}
}
