package chat_test

import (
	"context"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"iter"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-messaging/memory"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const (
	otherContext = "0190a5d1-7a2b-7c3d-8e4f-0000000000c9"
	otherItem    = "0190a5d1-7a2b-7c3d-8e4f-0000000000e9"
	otherSession = "0190a5d1-7a2b-7c3d-8e4f-0000000000a9"
	childContext = "0190a5d1-7a2b-7c3d-8e4f-0000000000c2"
	childSession = "0190a5d1-7a2b-7c3d-8e4f-0000000000a2"
)

type stream struct {
	t      *testing.T
	broker *memory.Broker
	n      int
}

func newStream(t *testing.T) *stream {
	return &stream{t: t, broker: memory.New()}
}

func (s *stream) publish(typ, subject string, at time.Time, data string) uint64 {
	s.t.Helper()
	s.n++
	e := event.Event{
		ID: "e" + strconv.Itoa(s.n), Source: "mikoshi", Type: typ, Subject: subject,
		DataContentType: "application/json", Time: at, Data: []byte(data),
	}
	if err := s.broker.Publish(s.t.Context(), e); err != nil {
		s.t.Fatalf("publish %s: %v", typ, err)
	}
	return uint64(s.n)
}

func (s *stream) recreate() {
	s.broker.Recreate()
	s.n = 0
}

func (s *stream) cursor(seq uint64) string {
	s.t.Helper()
	info, err := s.broker.Info(s.t.Context())
	if err != nil {
		s.t.Fatalf("info: %v", err)
	}
	return strconv.FormatInt(info.Created.UnixNano(), 10) + ":" + strconv.FormatUint(seq, 10)
}

func historyTool(t *testing.T, h messaging.History, responses ...sqltest.Response) agent.Tool {
	t.Helper()
	s, _ := serviceOver(t, h, policy, responses...)
	return tools(t, s)["history"]
}

func inScope(sessions ...string) []sqltest.Response {
	return []sqltest.Response{subtree(), subtree(), itemRows(itemA), sessionIDs(sessions...)}
}

func sessionIDs(ids ...string) sqltest.Response {
	r := sqltest.Response{Columns: []string{"id"}}
	for _, id := range ids {
		r.Rows = append(r.Rows, []driver.Value{id})
	}
	return r
}

type returned struct {
	Sequence uint64          `json:"sequence"`
	Type     string          `json:"type"`
	Subject  string          `json:"subject"`
	Time     time.Time       `json:"time"`
	Data     json.RawMessage `json:"data"`
}

type page struct {
	Events []returned `json:"events"`
	Next   *string    `json:"next"`
}

func historyPage(t *testing.T, tool agent.Tool, args string) page {
	t.Helper()
	raw, err := tool.Run(t.Context(), []byte(args))
	if err != nil {
		t.Fatalf("history %s: %v", args, err)
	}
	var p page
	if err := json.Unmarshal([]byte(raw), &p); err != nil {
		t.Fatalf("output %s: %v", raw, err)
	}
	return p
}

func sequences(p page) []uint64 {
	out := []uint64{}
	for _, e := range p.Events {
		out = append(out, e.Sequence)
	}
	return out
}

func TestHistory_DeclaresItsSchemaAndAllows(t *testing.T) {
	tool := historyTool(t, memory.New())
	if tool.Default != agent.Allow || tool.Key != "" {
		t.Errorf("history default %v, key %q; want allow and no key", tool.Default, tool.Key)
	}
	var schema struct {
		Properties struct {
			Types struct {
				Items struct {
					Enum []string `json:"enum"`
				} `json:"items"`
			} `json:"types"`
		} `json:"properties"`
		AdditionalProperties bool `json:"additionalProperties"`
	}
	if err := json.Unmarshal(tool.Parameters, &schema); err != nil {
		t.Fatal(err)
	}
	want := []string{
		"mikoshi.context.created", "mikoshi.context.renamed", "mikoshi.context.moved", "mikoshi.context.deleted",
		"mikoshi.item.created", "mikoshi.item.deleted", "mikoshi.context.item.added", "mikoshi.context.item.removed",
		"mikoshi.chat.turn.committed", "mikoshi.chat.rule.added", "mikoshi.chat.rule.removed", "mikoshi.chat.interaction.decided",
		"mikoshi.content.batch.committed", "mikoshi.content.ingested", "mikoshi.content.ingest.ended",
	}
	if !slices.Equal(schema.Properties.Types.Items.Enum, want) {
		t.Errorf("types enum = %v, want %v", schema.Properties.Types.Items.Enum, want)
	}
}

func TestHistory_ReturnsTheScopesEventsNewestFirst(t *testing.T) {
	s := newStream(t)
	created := s.publish("mikoshi.context.created", contextID, stamp, `{"id":"`+contextID+`"}`)
	s.publish("mikoshi.context.created", otherContext, stamp, `{}`)
	item := s.publish("mikoshi.item.created", itemA, stamp.Add(time.Minute), `{"id":"`+itemA+`"}`)
	s.publish("mikoshi.item.created", otherItem, stamp, `{}`)
	s.publish("mikoshi.chat.interaction.decided", sessionID, stamp, `{}`)
	rule := s.publish("mikoshi.chat.rule.added", contextID, stamp.Add(2*time.Minute), `{"tool":"search"}`)

	p := historyPage(t, historyTool(t, s.broker, inScope()...), `{"size":3}`)
	if got, want := sequences(p), []uint64{rule, item, created}; !slices.Equal(got, want) {
		t.Errorf("sequences = %v, want %v", got, want)
	}
	if p.Next != nil {
		t.Errorf("next = %q on the last page, want absent", *p.Next)
	}
	e := p.Events[1]
	if e.Type != "mikoshi.item.created" || e.Subject != itemA || !e.Time.Equal(stamp.Add(time.Minute)) || string(e.Data) != `{"id":"`+itemA+`"}` {
		t.Errorf("event = %+v, want the item's creation whole", e)
	}
}

func TestHistory_ReturnsTheContentEventsOfTheCoveredItems(t *testing.T) {
	other := strings.Repeat("b", 64)
	s := newStream(t)
	batch := s.publish("mikoshi.content.batch.committed", shaA, stamp, `{"sha256":"`+shaA+`"}`)
	s.publish("mikoshi.content.batch.committed", other, stamp, `{}`)
	ingested := s.publish("mikoshi.content.ingested", shaA, stamp, `{}`)
	s.publish("mikoshi.content.ingested", other, stamp, `{}`)
	ended := s.publish("mikoshi.content.ingest.ended", shaA, stamp, `{}`)
	s.publish("mikoshi.content.ingest.ended", other, stamp, `{}`)
	s.publish("mikoshi.item.created", shaA, stamp, `{}`)

	p := historyPage(t, historyTool(t, s.broker, inScope()...), `{"size":3}`)
	if got, want := sequences(p), []uint64{ended, ingested, batch}; !slices.Equal(got, want) {
		t.Errorf("sequences = %v, want %v, the covered item's content events alone", got, want)
	}
	p = historyPage(t, historyTool(t, s.broker, subtree(), subtree(), itemRows(), sessionIDs()), `{"size":3}`)
	if len(p.Events) != 0 {
		t.Errorf("events = %+v with no covered item, want none", p.Events)
	}
}

func TestHistory_BeginsAfterTheLatestReset(t *testing.T) {
	s := newStream(t)
	s.publish("mikoshi.context.created", contextID, stamp, `{}`)
	s.publish("mikoshi.database.reset", "empty", stamp, `"empty"`)
	s.publish("mikoshi.context.renamed", contextID, stamp, `{}`)
	reset := s.publish("mikoshi.database.reset", "empty", stamp, `"empty"`)
	after := s.publish("mikoshi.chat.rule.added", contextID, stamp, `{}`)

	p := historyPage(t, historyTool(t, s.broker, inScope()...), `{}`)
	if got, want := sequences(p), []uint64{after}; !slices.Equal(got, want) {
		t.Errorf("sequences = %v, want %v, after the latest reset and without it", got, want)
	}
	for _, cursor := range []string{s.cursor(reset), s.cursor(reset - 1)} {
		_, err := historyTool(t, s.broker, inScope()...).Run(t.Context(), []byte(`{"cursor":"`+cursor+`"}`))
		if err == nil || !strings.Contains(err.Error(), "reset") {
			t.Errorf("cursor %s: error = %v, want a refusal naming the reset", cursor, err)
		}
	}
}

func TestHistory_ReturnsTheDecisionsOfTheSubtreesSessions(t *testing.T) {
	s := newStream(t)
	mine := s.publish("mikoshi.chat.interaction.decided", sessionID, stamp, `{}`)
	s.publish("mikoshi.chat.interaction.decided", otherSession, stamp, `{}`)
	child := s.publish("mikoshi.chat.interaction.decided", childSession, stamp, `{}`)

	nodes := sqltest.Response{Columns: []string{"id", "kind", "filter"}, Rows: [][]driver.Value{{contextID, "explicit", nil}, {childContext, "explicit", nil}}}
	svc, rec := serviceOver(t, s.broker, policy, nodes, nodes, itemRows(), sessionIDs(sessionID, childSession))
	p := historyPage(t, tools(t, svc)["history"], `{}`)
	if got, want := sequences(p), []uint64{child, mine}; !slices.Equal(got, want) {
		t.Errorf("sequences = %v, want %v, the decisions in the subtree's sessions alone", got, want)
	}
	read := callsTo(rec, "SELECT id FROM chat_session")
	if len(read) != 1 || !slices.Equal(read[0].Args, []any{contextID, childContext}) {
		t.Errorf("sessions read = %+v, want the subtree's contexts", read)
	}
}

func TestHistory_ReturnsTheDeletionsOfWhatEnteredScope(t *testing.T) {
	const (
		early    = "0190a5d1-7a2b-7c3d-8e4f-0000000000c3"
		mover    = "0190a5d1-7a2b-7c3d-8e4f-0000000000c4"
		stranger = "0190a5d1-7a2b-7c3d-8e4f-0000000000c5"
	)
	s := newStream(t)
	s.publish("mikoshi.context.created", early, stamp, `{"id":"`+early+`","parent_id":"`+contextID+`"}`)
	s.publish("mikoshi.database.reset", "empty", stamp, `"empty"`)
	s.publish("mikoshi.context.created", childContext, stamp, `{"id":"`+childContext+`","parent_id":"`+contextID+`"}`)
	s.publish("mikoshi.context.created", stranger, stamp, `{"id":"`+stranger+`","parent_id":"`+otherContext+`"}`)
	s.publish("mikoshi.context.created", mover, stamp, `{"id":"`+mover+`","parent_id":null}`)
	s.publish("mikoshi.context.moved", mover, stamp, `{"id":"`+mover+`","parent_id":"`+childContext+`"}`)
	s.publish("mikoshi.context.item.added", childContext, stamp, `{"context_id":"`+childContext+`","item_id":"`+itemB+`"}`)
	s.publish("mikoshi.context.item.added", otherContext, stamp, `{"context_id":"`+otherContext+`","item_id":"`+otherItem+`"}`)
	s.publish("mikoshi.context.deleted", early, stamp, `{"id":"`+early+`"}`)
	s.publish("mikoshi.context.deleted", stranger, stamp, `{"id":"`+stranger+`"}`)
	s.publish("mikoshi.item.deleted", otherItem, stamp, `{"id":"`+otherItem+`"}`)
	item := s.publish("mikoshi.item.deleted", itemB, stamp, `{"id":"`+itemB+`"}`)
	moved := s.publish("mikoshi.context.deleted", mover, stamp, `{"id":"`+mover+`"}`)
	child := s.publish("mikoshi.context.deleted", childContext, stamp, `{"id":"`+childContext+`"}`)

	for name, tc := range map[string]struct {
		args      string
		responses []sqltest.Response
	}{
		"every type":     {`{"size":3}`, inScope()},
		"deletions only": {`{"types":["mikoshi.context.deleted","mikoshi.item.deleted"],"size":3}`, inScope()[:3]},
	} {
		p := historyPage(t, historyTool(t, s.broker, tc.responses...), tc.args)
		if got, want := sequences(p), []uint64{child, moved, item}; !slices.Equal(got, want) {
			t.Errorf("%s: sequences = %v, want %v, the deletions of what entered scope after the reset", name, got, want)
		}
		if p.Next != nil {
			t.Errorf("%s: next = %q, want absent", name, *p.Next)
		}
	}
}

func TestHistory_ReturnsTheDeletionsOfWhatEnteredScopeBeforeItsParent(t *testing.T) {
	const (
		outer     = "0190a5d1-7a2b-7c3d-8e4f-0000000000c6"
		inner     = "0190a5d1-7a2b-7c3d-8e4f-0000000000c7"
		departed  = "0190a5d1-7a2b-7c3d-8e4f-0000000000c8"
		withdrawn = "0190a5d1-7a2b-7c3d-8e4f-0000000000e3"
	)
	s := newStream(t)
	s.publish("mikoshi.database.reset", "empty", stamp, `"empty"`)
	s.publish("mikoshi.context.created", outer, stamp, `{"id":"`+outer+`","parent_id":null}`)
	s.publish("mikoshi.context.created", inner, stamp, `{"id":"`+inner+`","parent_id":"`+outer+`"}`)
	s.publish("mikoshi.context.created", departed, stamp, `{"id":"`+departed+`","parent_id":"`+outer+`"}`)
	s.publish("mikoshi.context.item.added", outer, stamp, `{"context_id":"`+outer+`","item_id":"`+itemB+`"}`)
	s.publish("mikoshi.context.item.added", outer, stamp, `{"context_id":"`+outer+`","item_id":"`+withdrawn+`"}`)
	s.publish("mikoshi.context.moved", departed, stamp, `{"id":"`+departed+`","parent_id":null}`)
	s.publish("mikoshi.context.item.removed", outer, stamp, `{"context_id":"`+outer+`","item_id":"`+withdrawn+`"}`)
	s.publish("mikoshi.context.moved", outer, stamp, `{"id":"`+outer+`","parent_id":"`+contextID+`"}`)
	item := s.publish("mikoshi.item.deleted", itemB, stamp, `{"id":"`+itemB+`"}`)
	s.publish("mikoshi.context.deleted", departed, stamp, `{"id":"`+departed+`"}`)
	s.publish("mikoshi.item.deleted", withdrawn, stamp, `{"id":"`+withdrawn+`"}`)
	innerDeleted := s.publish("mikoshi.context.deleted", inner, stamp, `{"id":"`+inner+`"}`)
	outerDeleted := s.publish("mikoshi.context.deleted", outer, stamp, `{"id":"`+outer+`"}`)

	p := historyPage(t, historyTool(t, s.broker, inScope()[:3]...), `{"types":["mikoshi.context.deleted","mikoshi.item.deleted"],"size":3}`)
	if got, want := sequences(p), []uint64{outerDeleted, innerDeleted, item}; !slices.Equal(got, want) || p.Next != nil {
		t.Errorf("sequences = %v, next present %t; want %v and no next, the deletions of what entered scope when its parent moved in, and not of what left its parent before", got, p.Next != nil, want)
	}
}

func TestHistory_LeavesOutTheDeletionsOfWhatWasDeletedBeforeItsParentEntered(t *testing.T) {
	const (
		outer   = "0190a5d1-7a2b-7c3d-8e4f-0000000000d6"
		gone    = "0190a5d1-7a2b-7c3d-8e4f-0000000000d7"
		goneRec = "0190a5d1-7a2b-7c3d-8e4f-0000000000f3"
	)
	s := newStream(t)
	s.publish("mikoshi.database.reset", "empty", stamp, `"empty"`)
	s.publish("mikoshi.context.created", outer, stamp, `{"id":"`+outer+`","parent_id":null}`)
	s.publish("mikoshi.context.created", gone, stamp, `{"id":"`+gone+`","parent_id":"`+outer+`"}`)
	s.publish("mikoshi.context.item.added", outer, stamp, `{"context_id":"`+outer+`","item_id":"`+goneRec+`"}`)
	s.publish("mikoshi.context.deleted", gone, stamp, `{"id":"`+gone+`"}`)
	s.publish("mikoshi.item.deleted", goneRec, stamp, `{"id":"`+goneRec+`"}`)
	s.publish("mikoshi.context.moved", outer, stamp, `{"id":"`+outer+`","parent_id":"`+contextID+`"}`)
	outerDeleted := s.publish("mikoshi.context.deleted", outer, stamp, `{"id":"`+outer+`"}`)

	p := historyPage(t, historyTool(t, s.broker, inScope()[:3]...), `{"types":["mikoshi.context.deleted","mikoshi.item.deleted"],"size":3}`)
	if got, want := sequences(p), []uint64{outerDeleted}; !slices.Equal(got, want) {
		t.Errorf("sequences = %v, want %v, the deletion of the context that entered and not of what was deleted beneath it before", got, want)
	}
}

func TestHistory_LeavesOutTheDeletionsUnderAContextTheStreamNeverPlaced(t *testing.T) {
	const withdrawn = "0190a5d1-7a2b-7c3d-8e4f-0000000000f4"
	s := newStream(t)
	s.publish("mikoshi.database.reset", "empty", stamp, `"empty"`)
	s.publish("mikoshi.context.item.added", childContext, stamp, `{"context_id":"`+childContext+`","item_id":"`+withdrawn+`"}`)
	s.publish("mikoshi.context.item.removed", childContext, stamp, `{"context_id":"`+childContext+`","item_id":"`+withdrawn+`"}`)
	s.publish("mikoshi.context.moved", childContext, stamp, `{"id":"`+childContext+`","parent_id":"`+contextID+`"}`)
	s.publish("mikoshi.item.deleted", withdrawn, stamp, `{"id":"`+withdrawn+`"}`)
	sub := subtree()
	sub.Rows = append(sub.Rows, []driver.Value{childContext, "explicit", nil})

	p := historyPage(t, historyTool(t, s.broker, sub, sub, itemRows(itemA)), `{"types":["mikoshi.item.deleted"],"size":3}`)
	if got := sequences(p); len(got) != 0 {
		t.Errorf("sequences = %v, want none, an item withdrawn from a context whose creation the stream does not hold", got)
	}
}

func TestHistory_PagesBackwardByCursor(t *testing.T) {
	s := newStream(t)
	var seqs []uint64
	for i := range 5 {
		seqs = append(seqs, s.publish("mikoshi.context.renamed", contextID, stamp.Add(time.Duration(i)*time.Second), `{}`))
	}

	first := historyPage(t, historyTool(t, s.broker, inScope()...), `{}`)
	if got, want := sequences(first), []uint64{seqs[4], seqs[3]}; !slices.Equal(got, want) {
		t.Fatalf("first page = %v, want %v at the default size", got, want)
	}
	if want := s.cursor(seqs[3]); first.Next == nil || *first.Next != want {
		t.Fatalf("next = %v, want %s, the stream's creation time and the page's oldest sequence", first.Next, want)
	}
	second := historyPage(t, historyTool(t, s.broker, inScope()...), `{"cursor":"`+*first.Next+`","size":3}`)
	if got, want := sequences(second), []uint64{seqs[2], seqs[1], seqs[0]}; !slices.Equal(got, want) {
		t.Errorf("second page = %v, want %v", got, want)
	}
	if second.Next != nil {
		t.Errorf("next = %q on the last page, want absent", *second.Next)
	}
}

func TestHistory_RefusesACursorFromBeforeTheStreamWasRecreated(t *testing.T) {
	s := newStream(t)
	for range 3 {
		s.publish("mikoshi.context.renamed", contextID, stamp, `{}`)
	}
	first := historyPage(t, historyTool(t, s.broker, inScope()...), `{}`)
	if first.Next == nil {
		t.Fatal("next absent, want a cursor into the first stream")
	}
	s.recreate()
	var seqs []uint64
	for range 3 {
		seqs = append(seqs, s.publish("mikoshi.context.renamed", contextID, stamp, `{}`))
	}

	_, err := historyTool(t, s.broker, inScope()...).Run(t.Context(), []byte(`{"cursor":"`+*first.Next+`"}`))
	if err == nil || !strings.Contains(err.Error(), "recreated") || !strings.Contains(err.Error(), "read again without a cursor") {
		t.Errorf("error = %v, want a refusal naming the recreated stream and telling the model to read again without a cursor", err)
	}
	fresh := historyPage(t, historyTool(t, s.broker, inScope()...), `{}`)
	if want := s.cursor(seqs[1]); fresh.Next == nil || *fresh.Next != want || *fresh.Next == *first.Next {
		t.Errorf("next after the recreation = %v, want %s, the new stream's creation time", fresh.Next, want)
	}
}

func TestHistory_RefusesACursorItDidNotWrite(t *testing.T) {
	s := newStream(t)
	for range 3 {
		s.publish("mikoshi.context.renamed", contextID, stamp, `{}`)
	}
	for name, cursor := range map[string]string{
		"a bare sequence":            "2",
		"a malformed cursor":         "h4",
		"a zero sequence":            s.cursor(0),
		"a sequence with no created": ":2",
		"a third part":               s.cursor(2) + ":1",
	} {
		_, err := historyTool(t, s.broker, inScope()...).Run(t.Context(), []byte(`{"cursor":"`+cursor+`"}`))
		if err == nil || !strings.HasPrefix(err.Error(), "history: ") || !strings.Contains(err.Error(), "read again without a cursor") {
			t.Errorf("%s: error = %v, want the tool's refusal telling the model to read again without a cursor", name, err)
		}
	}
}

func TestHistory_FiltersByTypeAndTime(t *testing.T) {
	s := newStream(t)
	s.publish("mikoshi.context.renamed", contextID, stamp, `{}`)
	early := s.publish("mikoshi.chat.rule.added", contextID, stamp, `{}`)
	middle := s.publish("mikoshi.chat.rule.removed", contextID, stamp.Add(time.Hour), `{}`)
	s.publish("mikoshi.chat.rule.added", contextID, stamp.Add(2*time.Hour), `{}`)

	for name, tc := range map[string]struct {
		args string
		want []uint64
	}{
		"types":       {`{"types":["mikoshi.chat.rule.added","mikoshi.chat.rule.removed"],"until":"2026-11-28T13:00:00Z"}`, []uint64{middle, early}},
		"since":       {`{"types":["mikoshi.chat.rule.removed","mikoshi.chat.rule.added"],"since":"2026-11-28T13:00:00Z","until":"2026-11-28T13:00:00Z"}`, []uint64{middle}},
		"offset time": {`{"since":"2026-11-28T18:30:00+05:30","until":"2026-11-28T18:30:00+05:30"}`, []uint64{middle}},
	} {
		p := historyPage(t, historyTool(t, s.broker, inScope()...), tc.args)
		if got := sequences(p); !slices.Equal(got, tc.want) {
			t.Errorf("%s: sequences = %v, want %v", name, got, tc.want)
		}
	}
}

func TestHistory_LeavesOutATurnsText(t *testing.T) {
	s := newStream(t)
	s.publish("mikoshi.chat.turn.committed", contextID, stamp, `{"session_id":"`+sessionID+`","took_ms":5,"model":"m","tool_calls":["search"],"citations":[],"text":"the answer","truncated":true}`)

	p := historyPage(t, historyTool(t, s.broker, inScope()...), `{}`)
	if len(p.Events) != 1 {
		t.Fatalf("events = %+v, want the turn", p.Events)
	}
	if got, want := string(p.Events[0].Data), `{"session_id":"`+sessionID+`","took_ms":5,"model":"m","tool_calls":["search"],"citations":[]}`; got != want {
		t.Errorf("data = %s, want %s", got, want)
	}
}

func TestHistory_RefusesBadArguments(t *testing.T) {
	for name, args := range map[string]string{
		"an unknown argument":      `{"after":"1"}`,
		"an unknown type":          `{"types":["mikoshi.database.reset"]}`,
		"a malformed since":        `{"since":"yesterday"}`,
		"a malformed until":        `{"until":"2026-11-28"}`,
		"until before since":       `{"since":"2026-11-28T13:00:00Z","until":"2026-11-28T12:00:00Z"}`,
		"a malformed cursor":       `{"cursor":"h4"}`,
		"a zero cursor":            `{"cursor":"0"}`,
		"a size above the maximum": `{"size":4}`,
		"a negative size":          `{"size":-1}`,
	} {
		if _, err := historyTool(t, memory.New()).Run(t.Context(), []byte(args)); err == nil || !strings.HasPrefix(err.Error(), "history: ") {
			t.Errorf("%s: error = %v, want the tool's refusal", name, err)
		}
	}
}

type failing struct{ err error }

func (f failing) Scan(context.Context, messaging.ScanOptions) iter.Seq2[messaging.Entry, error] {
	return func(yield func(messaging.Entry, error) bool) { yield(messaging.Entry{}, f.err) }
}

func (f failing) FollowStream(context.Context, messaging.StreamFollowOptions) iter.Seq2[messaging.Entry, error] {
	return func(yield func(messaging.Entry, error) bool) { yield(messaging.Entry{}, f.err) }
}

func (f failing) Get(context.Context, uint64) (messaging.Entry, error) {
	return messaging.Entry{}, f.err
}

func (f failing) Info(context.Context) (messaging.StreamInfo, error) {
	return messaging.StreamInfo{}, f.err
}

func TestHistory_ABrokerFailureIsItsError(t *testing.T) {
	down := errors.New("stream unavailable")
	_, err := historyTool(t, failing{down}, inScope()...).Run(t.Context(), []byte(`{}`))
	if !errors.Is(err, down) {
		t.Errorf("error = %v, want the broker's failure", err)
	}
}

func TestNew_RequiresAHistory(t *testing.T) {
	defer func() {
		if recover() == nil {
			t.Error("New with a nil history did not panic")
		}
	}()
	serviceOver(t, nil, policy)
}
