package chat_test

import (
	"database/sql/driver"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"reflect"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

func looking(q string) web.Query {
	return web.Query{Page: 1, Size: 2, Filters: []web.Filter{{Field: "q", Values: []string{q}}}}
}

func saidIn(t *testing.T, items chat.Items, children ...string) []sqltest.Response {
	t.Helper()
	raw, err := items.MarshalJSON()
	if err != nil {
		t.Fatal(err)
	}
	ids, err := json.Marshal(append([]string{}, children...))
	if err != nil {
		t.Fatal(err)
	}
	return []sqltest.Response{
		affected(1),
		{Columns: []string{"said_at", "session_id", "seq", "context_id", "name"}, Rows: [][]driver.Value{{stamp, sessionID, int64(3), contextID, nil}}},
		{Columns: []string{"session_id", "seq", "items", "children"}, Rows: [][]driver.Value{{sessionID, int64(3), raw, ids}}},
		{Columns: []string{"of", "id", "name"}, Rows: [][]driver.Value{{contextID, contextID, "harbor"}}},
	}
}

func personSaid(text string) protocol.Item {
	return protocol.Message{Role: protocol.RoleUser, Content: []protocol.ContentPart{protocol.InputText{Text: text}}}
}

func agentSaid(text string) protocol.Item {
	return protocol.Message{Role: protocol.RoleAssistant, Content: []protocol.ContentPart{protocol.OutputText{Text: text}}}
}

func passageOf(t *testing.T, q string, items ...protocol.Item) chat.SaidTurn {
	t.Helper()
	s, _ := service(t, saidIn(t, items)...)
	page, _, err := s.Said(t.Context(), looking(q))
	if err != nil || len(page) != 1 {
		t.Fatalf("Said %q = %+v, %v, want one turn", q, page, err)
	}
	return page[0]
}

func TestService_SaidNeedsAWordOfTwoCharactersAndTakesNoOtherFilter(t *testing.T) {
	s, rec := service(t)
	for name, q := range map[string]web.Query{
		"no words":            {},
		"blank words":         looking(" \t "),
		"one character":       looking("a"),
		"one wide character":  looking("神"),
		"single characters":   looking("a é 神"),
		"too many characters": looking(strings.Repeat("é", 201)),
		"no text":             looking("ab\xff"),
		"a NUL":               looking("ab\x00"),
		"a sort":              {Filters: looking("ab").Filters, Sort: []web.Sort{{Field: "said_at"}}},
		"another filter":      {Filters: append(looking("ab").Filters, web.Filter{Field: "role", Values: []string{"user"}})},
		"a malformed context": {Filters: append(looking("ab").Filters, web.Filter{Field: "context", Values: []string{"harbor"}})},
	} {
		if _, _, err := s.Said(t.Context(), q); !errors.Is(err, chat.ErrValidation) {
			t.Errorf("Said with %s = %v, want ErrValidation", name, err)
		}
	}
	sameOps(t, rec)
}

func TestService_SaidGivesThePassageThatHoldsTheMostWords(t *testing.T) {
	filler := strings.Repeat("filler ", 60)
	for name, c := range map[string]struct {
		q       string
		items   []protocol.Item
		role    protocol.Role
		passage string
	}{
		"a short question whole":      {"PIER", []protocol.Item{personSaid("Where is\n the  pier?"), agentSaid("By the pier.")}, protocol.RoleUser, "Where is the pier?"},
		"the answer that holds both":  {"pier noon", []protocol.Item{personSaid("Which pier?"), agentSaid("The pier, at noon.")}, protocol.RoleAssistant, "The pier, at noon."},
		"the part that holds both":    {"pier noon", []protocol.Item{agentSaid("pier " + filler + "at noon by the pier")}, protocol.RoleAssistant, "…" + strings.Repeat("filler ", 25) + "at noon by the pier"},
		"a message without the words": {"nowhere", []protocol.Item{personSaid("the rule of case differed")}, protocol.RoleUser, "the rule of case differed"},
		"words between others":        {"needle", []protocol.Item{personSaid(filler + "needle " + filler)}, protocol.RoleUser, "…" + strings.Repeat("filler ", 8) + "needle " + strings.TrimRight(strings.Repeat("filler ", 19), " ") + "…"},
	} {
		if got := passageOf(t, c.q, c.items...); got.Role != c.role || got.Passage != c.passage {
			t.Errorf("%s: %s %q, want %s %q", name, got.Role, got.Passage, c.role, c.passage)
		}
	}
}

func TestService_SaidNeverCutsAPassageWithinACharacter(t *testing.T) {
	for name, one := range map[string]string{
		"a combining accent": "e\u0301",
		"a joined family":    "👩‍👩‍👧",
		"a skin tone":        "👍🏽",
		"a flag":             "🇯🇵",
		"Hangul in parts":    "\u1112\u1161\u11ab",
		"a conjunct":         "\u0915\u094d\u0937\u093f",
		"a kana with a mark": "\uff76\uff9e",
	} {
		for shift := range utf8.RuneCountInString(one) {
			text := strings.Repeat("神", shift) + strings.Repeat(one, 150) + "幽霊" + strings.Repeat("神", shift) + strings.Repeat(one, 150)
			got := passageOf(t, "幽霊", personSaid(text)).Passage
			inner, ok := strings.CutPrefix(got, "…")
			inner, too := strings.CutSuffix(inner, "…")
			before, after, held := strings.Cut(inner, "幽霊"+strings.Repeat("神", shift))
			if !ok || !too || !held || strings.ReplaceAll(before, one, "") != "" || strings.ReplaceAll(after, one, "") != "" {
				t.Errorf("%s, %d on: passage = %q, want whole ones on both sides", name, shift, got)
			}
			if n := utf8.RuneCountInString(got); n < 180 || n > 220 {
				t.Errorf("%s, %d on: passage of %d characters", name, shift, n)
			}
		}
	}
}

func TestService_SaidEndsMarksWithoutEndAtALength(t *testing.T) {
	got := passageOf(t, "needle", personSaid("e"+strings.Repeat("\u0301", 5000)+" needle e"+strings.Repeat("\u0301", 5000))).Passage
	if n := utf8.RuneCountInString(got); !strings.Contains(got, "needle") || n > 300 {
		t.Errorf("passage of %d characters, want about 200 with the word in it", n)
	}
}

func TestService_SaidPassesOverASubAgentsResultAndTheServicesNote(t *testing.T) {
	result := `{"subagent_id":"` + childID + `","target":"` + targetID + `","name":"harbor.md","status":"finished","content":"needle"}`
	note := "(service) This message was sent to sub-agent " + childID + ", which is finished:\n\nthe needle, please"
	s, _ := service(t, saidIn(t, chat.Items{personSaid(result), personSaid(note)}, childID)...)
	page, _, err := s.Said(t.Context(), looking("needle"))
	if err != nil || len(page) != 1 || page[0].Passage != "the needle, please" {
		t.Errorf("Said = %+v, %v, want the person's own words", page, err)
	}
}

func TestService_AppendGivesTheStatementWhatWasSaidAndWhomItNames(t *testing.T) {
	result := `{"subagent_id":"` + childID + `","target":"` + targetID + `","name":"harbor.md","status":"finished","content":"returned"}`
	note := "(service) This message was sent to sub-agent " + childID + ", which is stopped:\n\nand then?"
	s, rec := service(t, sessionRows(sessionID), affected(1), turnRows(), eventWritten())
	turn := agent.Turn{
		Input:       []protocol.Item{personSaid("Where?"), personSaid(result), personSaid(note)},
		Output:      []protocol.Item{agentSaid("a\xffb"), protocol.FunctionCall{CallID: "c1", Name: "search", Arguments: `{"query":"it"}`}},
		ToolOutputs: []protocol.FunctionCallOutput{{CallID: "c1", Output: "found"}},
	}
	if err := s.Append(t.Context(), sessionID, turn); err != nil {
		t.Fatal(err)
	}
	want := []any{[]string{"Where?", result, note, "a\ufffdb"}, []string{"", childID, childID, ""}, []string{"", "", "and then?", ""}}
	if got := callsTo(rec, appending)[0].Args[3:]; !reflect.DeepEqual(got, want) {
		t.Errorf("said = %q, want %q", got, want)
	}
}

type canceled struct{}

func (canceled) Error() string    { return "canceling statement due to statement timeout" }
func (canceled) SQLState() string { return "57014" }

func TestSessionRoutes_SaidAnswersGatewayTimeoutOnceTheDatabaseEndsTheSearch(t *testing.T) {
	s, rec := service(t, affected(1), sqltest.Response{Err: canceled{}})
	r := web.NewRouter()
	r.Mount(web.NewModule(chat.SessionRoutes(s, web.Limits{DefaultSize: 10, MaxSize: 100, Cursor: true}, slog.New(slog.DiscardHandler))))
	res := serve(r, http.MethodGet, "/sessions/said?q="+url.QueryEscape("幽霊"))
	if res.Code != http.StatusGatewayTimeout || !strings.Contains(res.Body.String(), chat.ErrSaidTooLong.Error()) {
		t.Errorf("answer = %d %s, want 504 saying why", res.Code, res.Body)
	}
	if limit := rec.Calls()[1]; !strings.HasPrefix(limit.SQL, "SELECT set_config('statement_timeout'") || limit.Args[0] != "5000" {
		t.Errorf("first statement = %+v, want the limit of 5000 ms", limit)
	}
	sameOps(t, rec, begin, x, q, rollback)
}
