//go:build integration

package integration_test

import (
	"encoding/json"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-web-sdk/webtest"
	"github.com/standards-lab/sqlate/postgres/pgtest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

const (
	approve = chat.DecisionApprove
	deny    = chat.DecisionDeny
)

type refusal struct {
	name      string
	decisions []chat.Decision
	detail    string
}

func wantRefused(t *testing.T, c *webtest.Client, contextID, sessionID string, waiting []chat.Interaction, refusals []refusal) {
	t.Helper()
	for _, r := range refusals {
		p := c.Post(t, decisionsOf(contextID, sessionID), chat.Decisions{Decisions: r.decisions}).Problem(t, http.StatusBadRequest)
		if !strings.Contains(p.Detail, r.detail) {
			t.Errorf("%s: detail = %q, want %q", r.name, p.Detail, r.detail)
		}
		if got := readSession(t, c, contextID, sessionID).Pending; !reflect.DeepEqual(got, waiting) {
			t.Fatalf("%s: pending = %+v, want every call still waiting, %+v", r.name, got, waiting)
		}
	}
}

func askedIn(t *testing.T, s *integration.Service, contextID, sessionID, text string) []chat.Interaction {
	t.Helper()
	events, err := openStream(t, t.Context(), s, messagesOf(contextID, sessionID), text).rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	return required(t, events)
}

func outputsOf(t *testing.T, events []sse.Event, agent, callID string) []string {
	t.Helper()
	var out []string
	for _, e := range events {
		if e.Type != chat.EventToolResult {
			continue
		}
		if r := decodeData[chat.ToolResult](t, e); r.Agent == agent && r.CallID == callID {
			out = append(out, r.Output)
		}
	}
	return out
}

func wantDone(t *testing.T, events []sse.Event) {
	t.Helper()
	if last := events[len(events)-1]; last.Type != chat.EventDone {
		t.Fatalf("events = %v, last %s, want the answer done", eventNames(events), last.Data)
	}
}

func wantDecided(t *testing.T, db *pgtest.Database, id, decision, note string) {
	t.Helper()
	row := interactionRow(t, db, id)
	got := ""
	if row.note != nil {
		got = *row.note
	}
	if row.decision != decision || got != note {
		t.Errorf("interaction %s = %s %q, want %s %q", id, row.decision, got, decision, note)
	}
}

func TestChat_CallsOfTwoAgentsThatShareACallIDAreDecidedApartByID(t *testing.T) {
	const (
		meadowTask = "Summarize the meadow."
		meadowArgs = `{"target":"/harbor","instruction":"` + meadowTask + `","name":"meadow.md"}`
	)
	for name, c := range map[string]struct {
		turns  func(t *testing.T) []mainTurn
		agents int
	}{
		"the main agent's and a sub-agent's": {func(t *testing.T) []mainTurn {
			return []mainTurn{{"go", twoCalls(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")}, modelCall{"call-1/sub-1", "list", `{}`})}}
		}, 1},
		"two sub-agents'": {func(t *testing.T) []mainTurn {
			return []mainTurn{
				{`"name":"meadow.md"`, textReply(t, "Waiting.")},
				{`"name":"harbor.md"`, toolReply(t, modelCall{"call-1", "start_subagent", meadowArgs})},
				{"go", toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")})},
			}
		}, 2},
	} {
		t.Run(name, func(t *testing.T) {
			db := integration.Database(t)
			asks := []aitest.Reply{toolReply(t, modelCall{"sub-1", "list", `{}`}), textReply(t, boundFindings)}
			s := integration.Start(t, boundOptions(t, db, subagentEndpoint(t, c.turns(t), map[string][]aitest.Reply{harborTask: asks, meadowTask: asks})))
			client := s.Client()
			source := createContext(t, client, explicit(contexts.Root, "desk"))
			target := createContext(t, client, explicit(contexts.Root, "harbor"))
			addRule(t, client, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
			addRule(t, client, source.ID, `{"tool":"list","effect":"ask"}`)
			addRule(t, client, target.ID, `{"tool":"list","effect":"ask"}`)
			session := createSession(t, client, source.ID)

			waiting := askedIn(t, s, source.ID, session.ID, "go")
			if len(waiting) != 2 || waiting[0].CallID != "call-1/sub-1" || waiting[1].CallID != "call-1/sub-1" || waiting[0].ID == waiting[1].ID {
				t.Fatalf("interactions = %+v, want two calls that share call-1/sub-1", waiting)
			}
			asker := func(p chat.Interaction) string {
				if p.Agent == nil {
					return ""
				}
				return *p.Agent
			}
			first, second := asker(waiting[0]), asker(waiting[1])
			if (first == "") != (c.agents == 1) || second == "" || first == second {
				t.Fatalf("agents = %q, %q, want each call naming the agent that asks", first, second)
			}

			a, b := waiting[0].ID, waiting[1].ID
			wantRefused(t, client, source.ID, session.ID, waiting, []refusal{
				{"the shared call_id", []chat.Decision{{CallID: "call-1/sub-1", Decision: approve}}, `2 pending calls share the call_id "call-1/sub-1"; decide each by its id`},
				{"the shared call_id beside an id", []chat.Decision{{ID: a, Decision: deny}, {CallID: "call-1/sub-1", Decision: approve}}, "decide each by its id"},
				{"one id alone", []chat.Decision{{ID: a, Decision: approve}}, "calls " + b + " are undecided"},
				{"one id twice", []chat.Decision{{ID: a, Decision: approve}, {ID: a, Decision: deny}, {ID: b, Decision: deny}}, "is decided twice"},
				{"no name", []chat.Decision{{ID: a, Decision: approve}, {Decision: deny}}, "a decision names no call by id or call_id"},
				{"names of two calls", []chat.Decision{{ID: a, CallID: "call-1", Decision: approve}, {ID: b, Decision: deny}}, "name different calls"},
			})

			events := decide(t, s, decisionsOf(source.ID, session.ID),
				chat.Decision{ID: b, Decision: deny, Note: "not that one"},
				chat.Decision{ID: a, CallID: "call-1/sub-1", Decision: approve},
			)
			wantDone(t, events)
			wantDecided(t, db, a, approve, "")
			wantDecided(t, db, b, deny, "not that one")
			ran := outputsOf(t, events, first, map[bool]string{true: "call-1/sub-1", false: "sub-1"}[first == ""])
			if len(ran) != 1 || !strings.Contains(ran[0], `"items"`) {
				t.Errorf("approved call's outputs = %v, want its list", ran)
			}
			if got := outputsOf(t, events, second, "sub-1"); !slices.Equal(got, []string{`{"error":"the person denied the call","note":"not that one"}`}) {
				t.Errorf("denied call's outputs = %v, want its denial", got)
			}
		})
	}
}

func TestChat_TwoCallsOfOneAgentWithOneCallIDCanOnlyBeDeniedTogether(t *testing.T) {
	const text = "neither, say hello"
	for name, c := range map[string]struct {
		child     bool
		interrupt bool
	}{
		"the main agent's, by id":            {false, false},
		"the main agent's, by a message":     {false, true},
		"a paused sub-agent's, by id":        {true, false},
		"a paused sub-agent's, by a message": {true, true},
	} {
		t.Run(name, func(t *testing.T) {
			db := integration.Database(t)
			pair := func() aitest.Reply {
				return twoCalls(t, modelCall{"twin", "list", `{}`}, modelCall{"twin", "list", `{"size":1}`})
			}
			turns, callID := []mainTurn{{"go", pair()}}, "twin"
			if c.child {
				turns, callID = []mainTurn{{"go", toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")})}}, "call-1/twin"
			}
			s := integration.Start(t, boundOptions(t, db, subagentEndpoint(t, turns, map[string][]aitest.Reply{harborTask: {pair(), textReply(t, boundFindings)}})))
			client := s.Client()
			source := createContext(t, client, explicit(contexts.Root, "desk"))
			target := createContext(t, client, explicit(contexts.Root, "harbor"))
			addRule(t, client, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
			addRule(t, client, source.ID, `{"tool":"list","effect":"ask"}`)
			addRule(t, client, target.ID, `{"tool":"list","effect":"ask"}`)
			session := createSession(t, client, source.ID)

			waiting := askedIn(t, s, source.ID, session.ID, "go")
			if len(waiting) != 2 || waiting[0].CallID != callID || waiting[1].CallID != callID || waiting[0].ID == waiting[1].ID || (waiting[0].Agent != nil) != c.child {
				t.Fatalf("interactions = %+v, want one agent's two calls that share %s", waiting, callID)
			}
			a, b := waiting[0].ID, waiting[1].ID
			const refused = "can't be approved, because another call in its agent's turn has the same call_id"
			wantRefused(t, client, source.ID, session.ID, waiting, []refusal{
				{"both approved", []chat.Decision{{ID: a, Decision: approve}, {ID: b, Decision: approve}}, refused},
				{"the first approved", []chat.Decision{{ID: a, Decision: approve}, {ID: b, Decision: deny}}, refused},
				{"the second approved", []chat.Decision{{ID: a, Decision: deny}, {ID: b, Decision: approve}}, refused},
				{"one approved alone", []chat.Decision{{ID: b, Decision: approve}}, refused},
				{"one denied alone", []chat.Decision{{ID: a, Decision: deny}}, "calls " + b + " are undecided"},
				{"approved by call_id", []chat.Decision{{CallID: callID, Decision: approve}}, "decide each by its id"},
				{"denied by call_id", []chat.Decision{{CallID: callID, Decision: deny}}, "decide each by its id"},
			})

			var (
				events []sse.Event
				err    error
				notes  = []string{"not this", "nor this"}
				output = `{"error":"the person denied the call","note":"not this\nnor this"}`
			)
			if c.interrupt {
				notes, output = []string{text, text}, `{"error":"the person denied the call","note":"`+text+`"}`
				if events, err = openMessage(t, t.Context(), s, messagesOf(source.ID, session.ID), chat.SendMessage{Text: text, Interrupt: true}).rest(); err != nil {
					t.Fatalf("read the stream: %v", err)
				}
			} else {
				events = decide(t, s, decisionsOf(source.ID, session.ID), chat.Decision{ID: a, Decision: deny, Note: notes[0]}, chat.Decision{ID: b, Decision: deny, Note: notes[1]})
			}
			wantDone(t, events)
			wantDecided(t, db, a, deny, notes[0])
			wantDecided(t, db, b, deny, notes[1])
			asker := ""
			if c.child {
				asker = *waiting[0].Agent
				if got := finishedOf(t, events); len(got) != 1 || got[0].Status != chat.ChildFinished {
					t.Errorf("subagent_finished = %+v, want the sub-agent finished after its denials", got)
				}
			}
			if got := outputsOf(t, events, asker, "twin"); !slices.Equal(got, []string{output, output}) {
				t.Errorf("outputs = %v, want two denials, %s, and neither list run", got, output)
			}
			if got := readSession(t, client, source.ID, session.ID).Pending; len(got) != 0 {
				t.Errorf("pending = %+v, want none", got)
			}
		})
	}
}

func TestChat_ASubAgentsDeniedPairWaitingForASlotIsDeniedOnceASlotIsFree(t *testing.T) {
	db := integration.Database(t)
	endpoint := oneSlotEndpoint(t, db, twoCalls(t, modelCall{"twin", "list", `{}`}, modelCall{"twin", "list", `{"size":1}`}))
	opts := boundOptions(t, db, endpoint)
	opts.Env = append(opts.Env, "MIKOSHI_AGENT_MAX_SUBAGENTS=1")
	s := integration.Start(t, opts)
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	addRule(t, c, source.ID, `{"tool":"list","effect":"ask"}`)
	addRule(t, c, target.ID, `{"tool":"list","effect":"ask"}`)
	session := createSession(t, c, source.ID)

	waiting := askedIn(t, s, source.ID, session.ID, "go")
	if len(waiting) != 4 || waiting[2].CallID != "call-2/twin" || waiting[3].CallID != "call-2/twin" || waiting[2].Agent == nil {
		t.Fatalf("interactions = %+v, want the main agent's, the harbor's, then the meadow's two that share call-2/twin", waiting)
	}
	meadow := *waiting[2].Agent
	resumed := decide(t, s, decisionsOf(source.ID, session.ID),
		chat.Decision{ID: waiting[0].ID, Decision: deny, Note: "not now"},
		chat.Decision{ID: waiting[1].ID, Decision: deny},
		chat.Decision{ID: waiting[2].ID, Decision: deny, Note: "not this"},
		chat.Decision{ID: waiting[3].ID, Decision: deny, Note: "nor this"},
	)
	next := required(t, resumed)
	if len(next) != 1 || next[0].CallID != "m2" {
		t.Fatalf("interactions = %+v, want the main agent's new list alone", next)
	}
	if got := outputsOf(t, resumed, meadow, "twin"); len(got) != 0 {
		t.Fatalf("outputs = %v, want none before the meadow has a slot", got)
	}
	read := readSession(t, c, source.ID, session.ID).Pending
	if len(read) != 3 || read[1].Decision != deny || read[2].Decision != deny || !reflect.DeepEqual(read[1].Agent, &meadow) || !reflect.DeepEqual(read[2].Agent, &meadow) {
		t.Fatalf("pending = %+v, want the new list, then the meadow's two denied, waiting for a slot", read)
	}

	events := decide(t, s, decisionsOf(source.ID, session.ID), chat.Decision{ID: next[0].ID, Decision: deny, Note: "stop asking"})
	wantDone(t, events)
	denial := `{"error":"the person denied the call","note":"not this\nnor this"}`
	if got := outputsOf(t, events, meadow, "twin"); !slices.Equal(got, []string{denial, denial}) {
		t.Errorf("outputs = %v, want two denials with both notes, and neither list run", got)
	}
	if got := finishedOf(t, events); len(got) != 1 || got[0].Agent != meadow || got[0].Status != chat.ChildFinished {
		t.Errorf("subagent_finished = %+v, want the meadow finished after its denials", got)
	}
}

func TestChat_ACallThatSharesItsCallIDWithOneThatRanCanOnlyBeDenied(t *testing.T) {
	const text = "not that list"
	search, list := modelCall{"twin", "search", `{"query":"harbor"}`}, modelCall{"twin", "list", `{}`}
	for name, order := range map[string][2]modelCall{"ran first": {search, list}, "ran last": {list, search}} {
		for _, child := range []bool{false, true} {
			for _, interrupt := range []bool{false, true} {
				t.Run(name+map[bool]string{false: ", the main agent's", true: ", a sub-agent's"}[child]+map[bool]string{false: ", by id", true: ", by a message"}[interrupt], func(t *testing.T) {
					db := integration.Database(t)
					both := twoCalls(t, order[0], order[1])
					turns, callID := []mainTurn{{"go", both}}, "twin"
					if child {
						turns, callID = []mainTurn{{"go", toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")})}}, "call-1/twin"
					}
					endpoint := subagentEndpoint(t, turns, map[string][]aitest.Reply{harborTask: {both, textReply(t, boundFindings)}})
					s := integration.Start(t, boundOptions(t, db, endpoint))
					c := s.Client()
					source := createContext(t, c, explicit(contexts.Root, "desk"))
					target := createContext(t, c, explicit(contexts.Root, "harbor"))
					addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
					addRule(t, c, source.ID, `{"tool":"list","effect":"ask"}`)
					addRule(t, c, target.ID, `{"tool":"list","effect":"ask"}`)
					session := createSession(t, c, source.ID)

					waiting := askedIn(t, s, source.ID, session.ID, "go")
					if len(waiting) != 1 || waiting[0].CallID != callID || waiting[0].Name != "list" || (waiting[0].Agent != nil) != child {
						t.Fatalf("interactions = %+v, want the list alone, as %s", waiting, callID)
					}
					id := waiting[0].ID
					const refused = "can't be approved, because another call in its agent's turn has the same call_id"
					wantRefused(t, c, source.ID, session.ID, waiting, []refusal{
						{"approved by id", []chat.Decision{{ID: id, Decision: approve}}, refused},
						{"approved by call_id", []chat.Decision{{CallID: callID, Decision: approve}}, refused},
						{"always approved", []chat.Decision{{ID: id, Decision: approve, Always: true}}, refused},
					})

					var events []sse.Event
					if interrupt {
						var err error
						if events, err = openMessage(t, t.Context(), s, messagesOf(source.ID, session.ID), chat.SendMessage{Text: text, Interrupt: true}).rest(); err != nil {
							t.Fatalf("read the stream: %v", err)
						}
					} else {
						events = decide(t, s, decisionsOf(source.ID, session.ID), chat.Decision{ID: id, Decision: deny, Note: text})
					}
					wantDone(t, events)
					wantDecided(t, db, id, deny, text)
					asker := ""
					if child {
						asker = *waiting[0].Agent
					}
					denied := `{"error":"the person denied the call","note":"` + text + `"}`
					if got := outputsOf(t, events, asker, "twin"); !slices.Equal(got, []string{denied}) {
						t.Errorf("outputs = %v, want the denial alone: nothing runs", got)
					}
					var told []string
					for _, m := range sentRequests(t, endpoint, !child)[1] {
						if m.Role == "tool" {
							var content string
							if err := json.Unmarshal(m.Content, &content); err != nil {
								t.Fatal(err)
							}
							told = append(told, content)
						}
					}
					if len(told) != 2 || !strings.Contains(told[0], `"hits"`) || told[1] != denied {
						t.Errorf("the model reads outputs %v, want the search's as it was, then the denial", told)
					}
				})
			}
		}
	}
}
