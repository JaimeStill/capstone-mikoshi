package chat_test

import (
	"context"
	"database/sql/driver"
	"encoding/json/jsontext"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/internal/outboxtest"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const (
	parentID = "0190a5d1-7a2b-7c3d-8e4f-0000000000c2"
	ruleA    = "0190a5d1-7a2b-7c3d-8e4f-0000000000f1"
	ruleB    = "0190a5d1-7a2b-7c3d-8e4f-0000000000f2"
	ruleC    = "0190a5d1-7a2b-7c3d-8e4f-0000000000f3"
)

type stepRule struct {
	context  string
	depth    int64
	id       string
	tool     string
	argument string
	values   string
	effect   agent.Effect
}

func pathRows(rules ...stepRule) sqltest.Response {
	r := sqltest.Response{Columns: []string{"context_id", "depth", "id", "tool", "argument", "argument_values", "effect", "created_at"}}
	if len(rules) == 0 {
		rules = []stepRule{{context: contextID}, {context: contexts.Root, depth: 1}}
	}
	for _, s := range rules {
		if s.id == "" {
			r.Rows = append(r.Rows, []driver.Value{s.context, s.depth, nil, nil, nil, nil, nil, nil})
			continue
		}
		var argument, values driver.Value
		if s.argument != "" {
			argument, values = s.argument, []byte(s.values)
		}
		r.Rows = append(r.Rows, []driver.Value{s.context, s.depth, s.id, s.tool, argument, values, string(s.effect), stamp})
	}
	return r
}

func ruleRows(id, tool, argument, values string, effect agent.Effect) sqltest.Response {
	var arg, vals driver.Value
	if argument != "" {
		arg, vals = argument, []byte(values)
	}
	return sqltest.Response{
		Columns: []string{"id", "context_id", "tool", "argument", "argument_values", "effect", "created_at"},
		Rows:    [][]driver.Value{{id, contextID, tool, arg, vals, string(effect), stamp}},
	}
}

func TestService_RulesReadsTheContextsAndItsAncestorsRulesByOneWalk(t *testing.T) {
	s, rec := service(t, pathRows(
		stepRule{context: contextID, id: ruleA, tool: "read", argument: "item_id", values: `["x","y"]`, effect: agent.Deny},
		stepRule{context: parentID, depth: 1},
		stepRule{context: contexts.Root, depth: 2, id: ruleB, tool: "search", effect: agent.Allow},
	))
	got, err := s.Rules(t.Context(), contextID)
	if err != nil {
		t.Fatal(err)
	}
	want := chat.ContextRules{
		Rules:     []chat.Rule{{ID: ruleA, ContextID: contextID, Tool: "read", Argument: "item_id", Values: []string{"x", "y"}, Effect: agent.Deny, CreatedAt: stamp}},
		Inherited: []chat.Rule{{ID: ruleB, ContextID: contexts.Root, Tool: "search", Effect: agent.Allow, CreatedAt: stamp}},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("rules = %+v, want %+v", got, want)
	}
	calls := rec.Calls()
	if len(calls) != 1 || !strings.HasPrefix(calls[0].SQL, "WITH RECURSIVE up") || calls[0].Args[0] != contextID {
		t.Errorf("calls = %+v, want the one walk up from the context", calls)
	}
}

func TestService_RulesOfAContextWithNoneAreEmptyLists(t *testing.T) {
	s, _ := service(t, pathRows())
	got, err := s.Rules(t.Context(), contextID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Rules == nil || got.Inherited == nil || len(got.Rules)+len(got.Inherited) != 0 {
		t.Errorf("rules = %+v, want two empty lists", got)
	}
}

func TestService_RulesOfAnUnknownContextIsErrContextNotFound(t *testing.T) {
	s, _ := service(t, sqltest.Response{Columns: []string{"context_id"}})
	if _, err := s.Rules(t.Context(), contextID); !errors.Is(err, chat.ErrContextNotFound) {
		t.Errorf("Rules = %v, want ErrContextNotFound", err)
	}
}

func TestService_AddRuleInsertsItAndEmitsRuleAddedInItsTransaction(t *testing.T) {
	s, rec := service(t, ruleRows(ruleA, "read", "item_id", `["x"]`, agent.Ask), eventWritten())
	ctx := web.WithRequestID(context.Background(), requestID)
	got, err := s.AddRule(ctx, contextID, chat.CreateRule{Tool: "read", Argument: "item_id", Values: []string{"x"}, Effect: agent.Ask})
	if err != nil {
		t.Fatal(err)
	}
	want := chat.Rule{ID: ruleA, ContextID: contextID, Tool: "read", Argument: "item_id", Values: []string{"x"}, Effect: agent.Ask, CreatedAt: stamp}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("rule = %+v, want %+v", got, want)
	}
	sameOps(t, rec, begin, q, x, commit)
	insert := callsTo(rec, "INSERT INTO chat_rule")
	if len(insert) != 1 {
		t.Fatalf("inserts = %+v, want one", insert)
	}
	if a := insert[0].Args; a[1] != contextID || a[2] != "read" || a[3] != "item_id" || a[4] != `["x"]` || a[5] != "ask" {
		t.Errorf("insert args = %v, want the context, tool, argument, values, and effect", a)
	}
	events := outboxtest.Committed(t, rec)
	if len(events) != 1 {
		t.Fatalf("events committed = %d, want 1", len(events))
	}
	outboxtest.Want(t, events[0], "mikoshi.chat.rule.added", contextID, requestID, map[string]any{
		"id": ruleA, "context_id": contextID, "tool": "read", "argument": "item_id", "values": []string{"x"}, "effect": "ask",
	})
}

func TestService_AddRuleOnAWholeToolStoresNoArgument(t *testing.T) {
	s, rec := service(t, ruleRows(ruleA, "extract", "", "", agent.Deny), eventWritten())
	got, err := s.AddRule(t.Context(), contextID, chat.CreateRule{Tool: "extract", Effect: agent.Deny})
	if err != nil {
		t.Fatal(err)
	}
	if got.Argument != "" || got.Values != nil || got.Effect != agent.Deny {
		t.Errorf("rule = %+v, want a deny on every call of extract", got)
	}
	if a := callsTo(rec, "INSERT INTO chat_rule")[0].Args; a[3] != nil || a[4] != nil {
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
			s, rec := service(t)
			_, err := s.AddRule(t.Context(), contextID, c.rule)
			if !errors.Is(err, chat.ErrValidation) || !strings.Contains(err.Error(), c.want) || !strings.Contains(err.Error(), `tool "`+c.rule.Tool+`"`) {
				t.Errorf("AddRule = %v, want ErrValidation naming the rule and %q", err, c.want)
			}
			sameOps(t, rec)
		})
	}
}

func TestService_AddRuleUnderAnUnknownContextIsErrContextNotFoundAndEmitsNothing(t *testing.T) {
	s, rec := service(t, foreignKey("fk_chat_rule_context"))
	if _, err := s.AddRule(t.Context(), contextID, chat.CreateRule{Tool: "list", Effect: agent.Deny}); !errors.Is(err, chat.ErrContextNotFound) {
		t.Errorf("AddRule = %v, want ErrContextNotFound", err)
	}
	sameOps(t, rec, begin, q, rollback)
	outboxtest.NoneCommitted(t, rec)
}

func TestService_RemoveRuleDeletesItAndEmitsRuleRemovedInItsTransaction(t *testing.T) {
	s, rec := service(t, ruleRows(ruleA, "list", "", "", agent.Deny), affected(1), eventWritten())
	ctx := web.WithRequestID(context.Background(), requestID)
	if err := s.RemoveRule(ctx, contextID, ruleA); err != nil {
		t.Fatal(err)
	}
	sameOps(t, rec, begin, q, x, x, commit)
	del := callsTo(rec, "DELETE FROM chat_rule")
	if len(del) != 1 || del[0].Args[0] != ruleA || del[0].Args[1] != contextID {
		t.Errorf("delete = %+v, want the rule of the context", del)
	}
	events := outboxtest.Committed(t, rec)
	if len(events) != 1 {
		t.Fatalf("events committed = %d, want 1", len(events))
	}
	outboxtest.Want(t, events[0], "mikoshi.chat.rule.removed", contextID, requestID, map[string]any{
		"id": ruleA, "context_id": contextID, "tool": "list", "effect": "deny",
	})
}

func TestService_RemoveRuleOfAnUnknownRuleIsErrRuleNotFoundAndEmitsNothing(t *testing.T) {
	s, rec := service(t, none())
	if err := s.RemoveRule(t.Context(), contextID, ruleA); !errors.Is(err, chat.ErrRuleNotFound) {
		t.Errorf("RemoveRule = %v, want ErrRuleNotFound", err)
	}
	sameOps(t, rec, begin, q, rollback)
	outboxtest.NoneCommitted(t, rec)
}

func TestService_RulesRefuseMalformedIDs(t *testing.T) {
	s, rec := service(t)
	ctx := t.Context()
	checks := map[string]error{}
	_, checks["Rules"] = s.Rules(ctx, "x")
	_, checks["AddRule"] = s.AddRule(ctx, "x", chat.CreateRule{Tool: "list", Effect: agent.Allow})
	checks["RemoveRule context"] = s.RemoveRule(ctx, "x", ruleA)
	checks["RemoveRule rule"] = s.RemoveRule(ctx, contextID, "x")
	for name, err := range checks {
		if !errors.Is(err, chat.ErrValidation) {
			t.Errorf("%s = %v, want ErrValidation", name, err)
		}
	}
	sameOps(t, rec)
}

func readCall(item string) agent.Call {
	return agent.Call{Tool: "read", Arguments: jsontext.Value(`{"item_id":"` + item + `"}`), Default: agent.Allow}
}

func TestService_PolicyComposesThePathsRules(t *testing.T) {
	cases := []struct {
		name string
		path []stepRule
		call agent.Call
		want agent.Effect
	}{
		{"no rules takes the tool's default", nil, agent.Call{Tool: "read", Default: agent.Ask}, agent.Ask},
		{"no rules and no default allows", nil, agent.Call{Tool: "read"}, agent.Allow},
		{"a deny at an ancestor beats a nearer allow", []stepRule{
			{context: contextID, id: ruleA, tool: "read", effect: agent.Allow},
			{context: parentID, depth: 1},
			{context: contexts.Root, depth: 2, id: ruleB, tool: "read", argument: "item_id", values: `["x"]`, effect: agent.Deny},
		}, readCall("x"), agent.Deny},
		{"the nearest allow beats an ancestor's ask", []stepRule{
			{context: contextID},
			{context: parentID, depth: 1, id: ruleA, tool: "read", effect: agent.Allow},
			{context: contexts.Root, depth: 2, id: ruleB, tool: "read", effect: agent.Ask},
		}, readCall("x"), agent.Allow},
		{"the nearest ask beats an ancestor's allow", []stepRule{
			{context: contextID, id: ruleA, tool: "read", argument: "item_id", values: `["x"]`, effect: agent.Ask},
			{context: contexts.Root, depth: 1, id: ruleB, tool: "read", effect: agent.Allow},
		}, readCall("x"), agent.Ask},
		{"an ask beats an allow in the same context", []stepRule{
			{context: contextID, id: ruleA, tool: "read", effect: agent.Allow},
			{context: contextID, id: ruleC, tool: "read", argument: "item_id", values: `["x"]`, effect: agent.Ask},
			{context: contexts.Root, depth: 1},
		}, readCall("x"), agent.Ask},
		{"a keyed allow beats a whole-tool ask in the same context", []stepRule{
			{context: contextID, id: ruleA, tool: "read", effect: agent.Ask},
			{context: contextID, id: ruleC, tool: "read", argument: "item_id", values: `["x"]`, effect: agent.Allow},
			{context: contexts.Root, depth: 1},
		}, readCall("x"), agent.Allow},
		{"an ask beats an allow of equal specificity in the same context", []stepRule{
			{context: contextID, id: ruleA, tool: "read", effect: agent.Ask},
			{context: contextID, id: ruleC, tool: "read", effect: agent.Allow},
			{context: contexts.Root, depth: 1},
		}, readCall("x"), agent.Ask},
		{"a keyed allow does not reach past the nearest context", []stepRule{
			{context: contextID, id: ruleA, tool: "read", effect: agent.Ask},
			{context: contexts.Root, depth: 1, id: ruleB, tool: "read", argument: "item_id", values: `["x"]`, effect: agent.Allow},
		}, readCall("x"), agent.Ask},
		{"a rule whose values miss the call does not decide it", []stepRule{
			{context: contextID, id: ruleA, tool: "read", argument: "item_id", values: `["y"]`, effect: agent.Deny},
			{context: contexts.Root, depth: 1, id: ruleB, tool: "read", effect: agent.Ask},
		}, readCall("x"), agent.Ask},
		{"a rule on another tool does not decide the call", []stepRule{
			{context: contextID, id: ruleA, tool: "search", effect: agent.Deny},
			{context: contexts.Root, depth: 1},
		}, readCall("x"), agent.Allow},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s, rec := service(t, pathRows(c.path...))
			got, err := s.Policy(contextID).Decide(t.Context(), c.call)
			if err != nil {
				t.Fatal(err)
			}
			if got != c.want {
				t.Errorf("effect = %q, want %q", got, c.want)
			}
			if calls := rec.Calls(); len(calls) != 1 || calls[0].Args[0] != contextID {
				t.Errorf("calls = %+v, want one walk up from the session's context", calls)
			}
		})
	}
}

func TestService_PolicyEndsTheAnswerWhenTheWalkFails(t *testing.T) {
	s, _ := service(t, sqltest.Response{Err: errors.New("disk gone")})
	if _, err := s.Policy(contextID).Decide(t.Context(), readCall("x")); err == nil {
		t.Error("Decide = nil, want the walk's error")
	}
}

func TestAnswer_ADeniedToolReadsThePolicyError(t *testing.T) {
	opts := agentPolicy(t, 4,
		toolReply(t, modelCall{"c1", "search", `{"query":"harbor"}`}),
		textReply(t, "Searching is not allowed here."),
	)
	s, rec := serviceWith(t, opts, script(
		begun(), read(),
		claimed(queued(ownID, question)),
		[]sqltest.Response{pathRows(
			stepRule{context: contextID, id: ruleA, tool: "search", effect: agent.Allow},
			stepRule{context: contexts.Root, depth: 1, id: ruleB, tool: "search", effect: agent.Deny},
		)},
		committed(queued(ownID, question)),
		claimed(), committed(),
		released(),
	)...)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventMessageStarted, chat.EventToolCall, chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := events[2].Data.(chat.ToolResult); got.CallID != "c1" || !strings.Contains(got.Output, `"error"`) || !strings.Contains(got.Output, "policy denies") {
		t.Errorf("tool_result = %+v, want the policy's error output", got)
	}
	if got := callsTo(rec, "WITH RECURSIVE down"); len(got) != 0 {
		t.Errorf("subtree walks = %d, want none: the denied search never runs", len(got))
	}
}

func serveBody(h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rec, req)
	return rec
}

const rulesPath = "/contexts/" + contextID + "/rules"

func TestRoutes_RulesReadAddAndRemove(t *testing.T) {
	h, _ := routes(t,
		pathRows(stepRule{context: contextID}, stepRule{context: contexts.Root, depth: 1, id: ruleB, tool: "search", effect: agent.Allow}),
		ruleRows(ruleA, "read", "item_id", `["x"]`, agent.Deny), eventWritten(),
		ruleRows(ruleA, "read", "item_id", `["x"]`, agent.Deny), affected(1), eventWritten(),
	)
	res := serve(h, http.MethodGet, rulesPath)
	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `"rules":[]`) || !strings.Contains(res.Body.String(), `"inherited":[{"id":"`+ruleB+`","context_id":"`+contexts.Root+`"`) {
		t.Errorf("read = %d %s, want no own rules and the root's as inherited", res.Code, res.Body)
	}
	res = serveBody(h, http.MethodPost, rulesPath, `{"tool":"read","argument":"item_id","values":["x"],"effect":"deny"}`)
	if res.Code != http.StatusCreated || res.Header().Get("Location") != rulesPath+"/"+ruleA || !strings.Contains(res.Body.String(), `"id":"`+ruleA+`"`) {
		t.Errorf("add = %d %s at %q, want 201 with the rule at its Location", res.Code, res.Body, res.Header().Get("Location"))
	}
	if res := serve(h, http.MethodDelete, rulesPath+"/"+ruleA); res.Code != http.StatusNoContent {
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
		{"an unknown rule", http.MethodDelete, rulesPath + "/" + ruleA, "", []sqltest.Response{none()}, http.StatusNotFound, chat.ErrRuleNotFound.Error()},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h, _ := routes(t, c.responses...)
			res := serveBody(h, c.method, c.path, c.body)
			if res.Code != c.status || !strings.Contains(res.Body.String(), c.detail) {
				t.Errorf("status = %d (body %s), want %d with %q", res.Code, res.Body, c.status, c.detail)
			}
		})
	}
}
