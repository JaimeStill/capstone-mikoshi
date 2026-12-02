//go:build integration

package integration_test

import (
	"encoding/json"
	"encoding/json/jsontext"
	"net/http"
	"strings"
	"testing"
	"uuid"

	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/go-web-sdk/webtest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/integration"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

func rulesOf(contextID string) string { return "/api/contexts/" + contextID + "/rules" }

func addRule(t *testing.T, c *webtest.Client, contextID, body string) chat.Rule {
	t.Helper()
	res := c.Post(t, rulesOf(contextID), body)
	added := webtest.Decode[chat.Rule](t, res, http.StatusCreated)
	if loc := res.Header.Get("Location"); loc != rulesOf(contextID)+"/"+added.ID {
		t.Errorf("Location = %q, want %s/%s", loc, rulesOf(contextID), added.ID)
	}
	return added
}

func ruleData(t *testing.T, raw []byte) chat.RuleData {
	t.Helper()
	var d chat.RuleData
	if err := json.Unmarshal(raw, &d); err != nil {
		t.Fatalf("rule event data %s: %v", raw, err)
	}
	return d
}

func TestChat_RuleRoutesAddReadAndRemoveWithTheirEvents(t *testing.T) {
	c := integration.Start(t, integration.Options{}).Client()
	parent := createContext(t, c, explicit(contexts.Root, "rules"))
	child := createContext(t, c, explicit(parent.ID, "child"))
	published := integration.Subscribe(t, chat.ChatRuleAdded.Type(), chat.ChatRuleRemoved.Type())

	inherited := addRule(t, c, parent.ID, `{"tool":"search","effect":"deny"}`)
	own := addRule(t, c, child.ID, `{"tool":"read","argument":"item_id","values":["a","b"],"effect":"ask"}`)
	if id, err := uuid.Parse(own.ID); err != nil || id[6]>>4 != 7 {
		t.Errorf("id %q, want a version-7 UUID", own.ID)
	}
	if own.ContextID != child.ID || own.Tool != "read" || own.Argument != "item_id" || strings.Join(own.Values, ",") != "a,b" || own.Effect != agent.Ask {
		t.Errorf("added %+v, want the child's ask on read's item_id a and b", own)
	}

	read := webtest.Decode[chat.ContextRules](t, c.Get(t, rulesOf(child.ID)), http.StatusOK)
	if len(read.Rules) != 1 || read.Rules[0].ID != own.ID || len(read.Inherited) != 1 ||
		read.Inherited[0].ID != inherited.ID || read.Inherited[0].ContextID != parent.ID || read.Inherited[0].Effect != agent.Deny {
		t.Errorf("child's rules = %+v, want its own ask and the parent's deny as inherited", read)
	}
	top := webtest.Decode[chat.ContextRules](t, c.Get(t, rulesOf(parent.ID)), http.StatusOK)
	if len(top.Rules) != 1 || top.Rules[0].ID != inherited.ID || len(top.Inherited) != 0 {
		t.Errorf("parent's rules = %+v, want its deny and nothing inherited", top)
	}

	added := published.AwaitType(t, chat.ChatRuleAdded.Type(), child.ID)
	if d := ruleData(t, added.Data); d.ID != own.ID || d.ContextID != child.ID || d.Tool != "read" || d.Argument != "item_id" || len(d.Values) != 2 || d.Effect != agent.Ask {
		t.Errorf("rule.added = %s, want the child's rule", added.Data)
	}
	if e := published.AwaitType(t, chat.ChatRuleAdded.Type(), parent.ID); ruleData(t, e.Data).ID != inherited.ID {
		t.Errorf("rule.added = %s, want the parent's rule", e.Data)
	}

	c.Delete(t, rulesOf(child.ID)+"/"+own.ID).Expect(t, http.StatusNoContent)
	removed := published.AwaitType(t, chat.ChatRuleRemoved.Type(), child.ID)
	if d := ruleData(t, removed.Data); d.ID != own.ID || d.Tool != "read" || d.Effect != agent.Ask {
		t.Errorf("rule.removed = %s, want the removed rule", removed.Data)
	}
	after := webtest.Decode[chat.ContextRules](t, c.Get(t, rulesOf(child.ID)), http.StatusOK)
	if len(after.Rules) != 0 || len(after.Inherited) != 1 {
		t.Errorf("child's rules after the removal = %+v, want none of its own and the parent's still inherited", after)
	}
	if p := c.Delete(t, rulesOf(child.ID)+"/"+own.ID).Problem(t, http.StatusNotFound); p.Detail != chat.ErrRuleNotFound.Error() {
		t.Errorf("second removal detail = %q, want %q", p.Detail, chat.ErrRuleNotFound.Error())
	}
}

func TestChat_RuleRefusals(t *testing.T) {
	c := integration.Start(t, integration.Options{}).Client()
	ctx := createContext(t, c, explicit(contexts.Root, "refusals"))
	other := createContext(t, c, explicit(contexts.Root, "other"))
	foreign := addRule(t, c, other.ID, `{"tool":"list","effect":"deny"}`)

	for body, want := range map[string]string{
		`{"tool":"shell","effect":"allow"}`:                                  "unknown tool",
		`{"tool":"list","argument":"query","values":["x"],"effect":"allow"}`: "declares no such argument",
		`{"tool":"list","effect":"sometimes"}`:                               "allow, deny, or ask",
		`{"tool":"read","argument":"item_id","values":[],"effect":"deny"}`:   "at least one value",
	} {
		p := c.Post(t, rulesOf(ctx.ID), body).Problem(t, http.StatusBadRequest)
		if !strings.Contains(p.Detail, want) || !strings.Contains(p.Detail, "rule (tool") {
			t.Errorf("POST %s detail = %q, want the rule named and %q", body, p.Detail, want)
		}
	}
	missing := uuid.NewV7().String()
	for name, p := range map[string]web.Problem{
		"read of an unknown context": c.Get(t, rulesOf(missing)).Problem(t, http.StatusNotFound),
		"add to an unknown context":  c.Post(t, rulesOf(missing), `{"tool":"list","effect":"deny"}`).Problem(t, http.StatusNotFound),
	} {
		if p.Detail != chat.ErrContextNotFound.Error() {
			t.Errorf("%s detail = %q, want %q", name, p.Detail, chat.ErrContextNotFound.Error())
		}
	}
	for name, p := range map[string]web.Problem{
		"removal of an unknown rule":        c.Delete(t, rulesOf(ctx.ID)+"/"+missing).Problem(t, http.StatusNotFound),
		"removal of another context's rule": c.Delete(t, rulesOf(ctx.ID)+"/"+foreign.ID).Problem(t, http.StatusNotFound),
	} {
		if p.Detail != chat.ErrRuleNotFound.Error() {
			t.Errorf("%s detail = %q, want %q", name, p.Detail, chat.ErrRuleNotFound.Error())
		}
	}
	c.Get(t, rulesOf("x")).Expect(t, http.StatusBadRequest)
	c.Delete(t, rulesOf(ctx.ID)+"/x").Expect(t, http.StatusBadRequest)
	if got := webtest.Decode[chat.ContextRules](t, c.Get(t, rulesOf(ctx.ID)), http.StatusOK); len(got.Rules) != 0 {
		t.Errorf("rules after the refusals = %+v, want none", got)
	}
}

func TestChat_RulesDeletedWithTheirContext(t *testing.T) {
	_, db, c := chatService(t)
	parent := createContext(t, c, explicit(contexts.Root, "parent"))
	child := createContext(t, c, explicit(parent.ID, "child"))
	kept := createContext(t, c, explicit(contexts.Root, "kept"))
	gone := addRule(t, c, child.ID, `{"tool":"search","effect":"deny"}`)
	keep := addRule(t, c, kept.ID, `{"tool":"search","effect":"deny"}`)

	c.Delete(t, "/api/contexts/"+parent.ID+"?confirm=1").Expect(t, http.StatusNoContent)

	if n := countRows(t, db, "SELECT count(*) FROM chat_rule WHERE id = $1", gone.ID); n != 0 {
		t.Errorf("rules of the deleted subtree = %d, want none", n)
	}
	if n := countRows(t, db, "SELECT count(*) FROM chat_rule WHERE id = $1", keep.ID); n != 1 {
		t.Errorf("rules of the kept context = %d, want its one", n)
	}
}

func TestChat_PolicyComposesTheStoredRulesOnThePath(t *testing.T) {
	s, _, c := chatService(t)
	top := createContext(t, c, explicit(contexts.Root, "top"))
	mid := createContext(t, c, explicit(top.ID, "mid"))
	leaf := createContext(t, c, explicit(mid.ID, "leaf"))
	addRule(t, c, top.ID, `{"tool":"read","argument":"item_id","values":["secret"],"effect":"deny"}`)
	addRule(t, c, top.ID, `{"tool":"list","effect":"ask"}`)
	addRule(t, c, mid.ID, `{"tool":"read","effect":"ask"}`)
	addRule(t, c, leaf.ID, `{"tool":"read","effect":"allow"}`)
	addRule(t, c, leaf.ID, `{"tool":"list","effect":"allow"}`)

	read := func(item string) agent.Call {
		return agent.Call{Tool: "read", Arguments: jsontext.Value(`{"item_id":"` + item + `"}`), Default: agent.Allow}
	}
	for _, tc := range []struct {
		name    string
		context string
		call    agent.Call
		want    agent.Effect
	}{
		{"a deny at the top beats the leaf's allow", leaf.ID, read("secret"), agent.Deny},
		{"the leaf's allow beats the middle's ask", leaf.ID, read("open"), agent.Allow},
		{"the middle's ask decides below the leaf", mid.ID, read("open"), agent.Ask},
		{"the leaf's allow beats the top's ask", leaf.ID, agent.Call{Tool: "list", Default: agent.Allow}, agent.Allow},
		{"no rule takes the tool's default", top.ID, agent.Call{Tool: "search", Default: agent.Allow}, agent.Allow},
	} {
		got, err := s.Policy(tc.context).Decide(t.Context(), tc.call)
		if err != nil {
			t.Fatalf("%s: %v", tc.name, err)
		}
		if got != tc.want {
			t.Errorf("%s: effect = %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestChat_ToolsRouteListsTheToolsWithTheirDefaultsAndKeys(t *testing.T) {
	c := integration.Start(t, integration.Options{}).Client()
	read := webtest.Decode[struct {
		Tools []map[string]jsontext.Value `json:"tools"`
	}](t, c.Get(t, "/api/tools"), http.StatusOK)
	want := []string{"search", "list", "read", "history", "extract", "save_analysis", "start_subagent", "relay_to_subagent", "stop_subagent"}
	var names []string
	for _, tool := range read.Tools {
		var name string
		if err := json.Unmarshal(tool["name"], &name); err != nil {
			t.Fatalf("tool name %s: %v", tool["name"], err)
		}
		names = append(names, name)
		def, key := string(tool["default"]), tool["key"]
		switch name {
		case "start_subagent":
			if def != `"ask"` || string(key) != `"target"` {
				t.Errorf("start_subagent default %s, key %s, want ask and target", def, key)
			}
		default:
			if _, has := tool["key"]; def != `"allow"` || has {
				t.Errorf("%s default %s, key %s, want allow and no key field", name, def, key)
			}
		}
	}
	if strings.Join(names, ",") != strings.Join(want, ",") {
		t.Errorf("tools = %v, want %v", names, want)
	}
}
