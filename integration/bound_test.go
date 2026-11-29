//go:build integration

package integration_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/go-web-sdk/webtest"
	"github.com/standards-lab/sqlate/migrate"
	"github.com/standards-lab/sqlate/postgres/pgtest"

	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

const boundFindings = "The harbor lies north of the meadow."

func boundArguments(target string) string {
	return `{"target":"` + target + `","instruction":"Summarize the harbor.","name":"harbor.md"}`
}

type boundResult struct {
	ItemID  string `json:"item_id"`
	Content string `json:"content"`
}

func childOf(t *testing.T, db *pgtest.Database, parentID string) (id, contextID string) {
	t.Helper()
	err := db.Pool.QueryRowContext(t.Context(),
		`SELECT id::text, context_id::text FROM chat_session WHERE parent_session_id = $1`, parentID,
	).Scan(&id, &contextID)
	if err != nil {
		t.Fatalf("read the child session of %s: %v", parentID, err)
	}
	return id, contextID
}

func twoCalls(t *testing.T, a, b modelCall) aitest.RawReply {
	frames := []aitest.Frame{
		frame(t, map[string]any{"role": "assistant"}, nil, nil),
		frame(t, map[string]any{"tool_calls": []any{
			map[string]any{"index": 0, "id": a.id, "type": "function", "function": map[string]any{"name": a.name, "arguments": a.args}},
			map[string]any{"index": 1, "id": b.id, "type": "function", "function": map[string]any{"name": b.name, "arguments": b.args}},
		}}, nil, nil),
	}
	return aitest.RawReply{Frames: append(frames, ending(t, "tool_calls")...)}
}

func decidedEvents(t *testing.T, published *integration.Stream, contextID, sessionID string, turns int) []chat.InteractionDecidedData {
	t.Helper()
	processtest.WaitFor(t, "the session's turns committed", func() bool {
		n := 0
		for _, e := range published.Received() {
			if e.Type == chat.ChatTurnCommitted.Type() && e.Subject == contextID {
				n++
			}
		}
		return n >= turns
	})
	var out []chat.InteractionDecidedData
	for _, e := range published.Received() {
		if e.Type != chat.ChatInteractionDecided.Type() || e.Subject != sessionID {
			continue
		}
		var data chat.InteractionDecidedData
		if err := json.Unmarshal(e.Data, &data); err != nil {
			t.Fatalf("interaction.decided data %s: %v", e.Data, err)
		}
		out = append(out, data)
	}
	return out
}

func decidedIDs(d chat.InteractionDecidedData) map[string]string {
	out := map[string]string{}
	for _, c := range d.Calls {
		out[c.InteractionID] = c.Decision
	}
	return out
}

func boundOptions(db *pgtest.Database, endpoint *aitest.Endpoint) integration.Options {
	opts := agentOptions(db, endpoint)
	opts.Env = append(opts.Env, "MIKOSHI_STORAGE_CONTAINER="+bucketName())
	return opts
}

func TestChat_ABoundAnalysisStopsForApprovalAndItsApprovalSavesTheAnalysisInTheTarget(t *testing.T) {
	db := integration.Database(t)
	endpoint := agentEndpoint(t,
		toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor-files")}),
		textReply(t, boundFindings),
		textReply(t, "Saved the summary."),
	)
	s := integration.Start(t, boundOptions(db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor-files"))
	session := createSession(t, c, source.ID)
	published := integration.Subscribe(t, items.ItemCreated.Type(), items.ContextItemAdded.Type())

	st := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "summarize the harbor files")
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	pending := required(t, events)
	if len(pending) != 1 || pending[0].Name != "start_subagent" || pending[0].Arguments != boundArguments(target.ID) {
		t.Fatalf("interactions = %+v, want the bound analysis asking, its target named by id", pending)
	}
	if got := countRows(t, db, `SELECT count(*) FROM chat_session WHERE parent_session_id = $1`, session.ID); got != 0 {
		t.Errorf("child sessions before the approval = %d, want none", got)
	}

	resumed := decide(t, s, decisionsOf(source.ID, session.ID), chat.Decision{CallID: "call-1", Decision: chat.DecisionApprove})
	want := []string{chat.EventToolResult, chat.EventTurnCommitted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}
	if got := eventNames(resumed); !reflect.DeepEqual(got, want) {
		t.Fatalf("resumed events = %v, want %v", got, want)
	}
	var out boundResult
	if err := json.Unmarshal([]byte(decodeData[chat.ToolResult](t, resumed[0]).Output), &out); err != nil || out.ItemID == "" || out.Content != boundFindings {
		t.Fatalf("tool_result = %+v (%v), want the analysis's id and content", out, err)
	}

	childID, childContext := childOf(t, db, session.ID)
	if childContext != target.ID {
		t.Errorf("child session's context = %s, want the target %s", childContext, target.ID)
	}
	if got := turnCount(t, db, childID); got != 1 {
		t.Errorf("child turns = %d, want the sub-agent's one model call", got)
	}
	if got := messageRoles(modelMessages(t, endpoint, 2)); !reflect.DeepEqual(got, []string{"system", "user"}) {
		t.Errorf("sub-agent's model call's roles = %v, want the system prompt and the instruction alone", got)
	}
	listed := webtest.Decode[web.Page[chat.Session]](t, c.Get(t, sessionsOf(target.ID)), http.StatusOK)
	if len(listed.Items) != 0 {
		t.Errorf("target's sessions = %+v, want the child session left out", listed.Items)
	}
	c.Get(t, sessionsOf(target.ID)+"/"+childID).Expect(t, http.StatusNotFound)

	row := interactionRow(t, db, pending[0].ID)
	read := webtest.Decode[items.Item](t, c.Get(t, "/api/items/"+out.ItemID), http.StatusOK)
	o := read.Origin
	if read.Name != "harbor.md" || read.MediaType != "text/markdown; charset=utf-8" || o == nil ||
		o.ContextID != source.ID || o.TargetContextID != target.ID || o.SessionID != session.ID || o.TurnSeq != nil ||
		o.Model == "" || o.SystemPrompt == nil || o.Messages != nil || o.Instruction == nil || *o.Instruction != "Summarize the harbor." ||
		o.Schema != nil {
		t.Fatalf("read = %+v with origin %+v, want harbor.md, markdown, the third origin shape", read, o)
	}
	if a := o.Approval; a == nil || a.DecisionID != row.decisionID || a.RequestID != row.requestID || a.DecidedAt.IsZero() ||
		time.Since(a.DecidedAt) > time.Minute {
		t.Errorf("approval = %+v, want the decision %s under request %s", o.Approval, row.decisionID, row.requestID)
	}
	if got := countRows(t, db, `SELECT count(*) FROM context_item WHERE context_id = $1 AND item_id = $2`, target.ID, out.ItemID); got != 1 {
		t.Errorf("references in the target = %d, want the analysis placed there", got)
	}
	if got := countRows(t, db, `SELECT count(*) FROM context_item WHERE context_id = $1`, source.ID); got != 0 {
		t.Errorf("references in the source = %d, want none", got)
	}

	e := published.AwaitType(t, items.ItemCreated.Type(), out.ItemID)
	var data items.ItemData
	if err := json.Unmarshal(e.Data, &data); err != nil {
		t.Fatalf("item.created data %s: %v", e.Data, err)
	}
	if data.Origin == nil || data.Origin.ContextID != source.ID || data.Origin.TargetContextID != target.ID ||
		data.Origin.SessionID != session.ID || data.Origin.Approval == nil || data.Origin.Approval.DecisionID != row.decisionID ||
		data.Origin.Approval.RequestID != row.requestID {
		t.Errorf("item.created = %s, want the source, the target, the session, and the approval", e.Data)
	}
	for _, never := range []string{"Summarize the harbor.", "system_prompt", "instruction", "approver"} {
		if bytes.Contains(e.Data, []byte(never)) {
			t.Errorf("item.created data = %s, want no %q", e.Data, never)
		}
	}
	published.AwaitType(t, items.ContextItemAdded.Type(), target.ID)

	c.Delete(t, "/api/contexts/"+source.ID).Expect(t, http.StatusNoContent)
	if got := countRows(t, db, `SELECT count(*) FROM chat_session WHERE id = $1`, childID); got != 0 {
		t.Errorf("child sessions after the parent's deletion = %d, want it deleted with its parent", got)
	}
	if got := countRows(t, db, `SELECT count(*) FROM item WHERE id = $1`, out.ItemID); got != 1 {
		t.Errorf("analyses after the parent's deletion = %d, want the analysis standing", got)
	}
}

func TestChat_AnAskInTheSubAgentStopsTheWholeAnswerAndTheParentsRouteResumesIt(t *testing.T) {
	db := integration.Database(t)
	endpoint := agentEndpoint(t,
		toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor-files")}),
		toolReply(t, modelCall{"sub-1", "list", `{}`}),
		textReply(t, boundFindings),
		textReply(t, "Saved the summary."),
	)
	s := integration.Start(t, boundOptions(db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor-files"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	addRule(t, c, target.ID, `{"tool":"list","effect":"ask"}`)
	session := createSession(t, c, source.ID)
	published := integration.Subscribe(t, items.ItemCreated.Type(), chat.ChatInteractionDecided.Type(), chat.ChatTurnCommitted.Type())

	st := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "summarize the harbor files")
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	want := []string{chat.EventMessageStarted, chat.EventToolCall, chat.EventTurnCommitted, chat.EventInteractionRequired}
	if got := eventNames(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v: the sub-agent's ask stops the parent", got, want)
	}
	pending := required(t, events)
	if len(pending) != 1 || pending[0].CallID != "call-1/sub-1" || pending[0].Name != "list" {
		t.Fatalf("interactions = %+v, want the sub-agent's list, listed under the parent's call", pending)
	}
	if got := readSession(t, c, source.ID, session.ID).Pending; !reflect.DeepEqual(got, pending) {
		t.Errorf("parent's pending = %+v, want the sub-agent's call %+v", got, pending)
	}
	if leased(t, db, session.ID) {
		t.Error("leased after the stop, want released")
	}
	q := queueMessageTo(t, c, messagesOf(source.ID, session.ID), "and the meadow?")

	resumed := decide(t, s, decisionsOf(source.ID, session.ID), chat.Decision{CallID: "call-1/sub-1", Decision: chat.DecisionApprove})
	want = []string{
		chat.EventToolResult, chat.EventTurnCommitted, chat.EventTextDelta, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := eventNames(resumed); !reflect.DeepEqual(got, want) {
		t.Fatalf("resumed events = %v, want %v", got, want)
	}
	if got := decodeData[chat.MessageStarted](t, resumed[4]); got.ID != q.ID {
		t.Errorf("message_started = %+v, want the message queued while the sub-agent waited", got)
	}
	result := decodeData[chat.ToolResult](t, resumed[0])
	var out boundResult
	if err := json.Unmarshal([]byte(result.Output), &out); err != nil || result.CallID != "call-1" || out.Content != boundFindings {
		t.Fatalf("tool_result = %+v, want the parent's bound call with the analysis", result)
	}
	childID, _ := childOf(t, db, session.ID)
	if got := turnCount(t, db, childID); got != 3 {
		t.Errorf("child turns = %d, want the ask, the decided call, and the answer", got)
	}
	if got := messageRoles(modelMessages(t, endpoint, 3)); !reflect.DeepEqual(got, []string{"system", "user", "assistant", "tool"}) {
		t.Errorf("sub-agent's resumed model call's roles = %v, want its own session with the approved list's output", got)
	}
	row := interactionRow(t, db, pending[0].ID)
	if row.decision != "approve" || !row.decided {
		t.Errorf("child's interaction = %+v, want approved", row)
	}
	read := webtest.Decode[items.Item](t, c.Get(t, "/api/items/"+out.ItemID), http.StatusOK)
	if read.Origin == nil || read.Origin.TargetContextID != target.ID || read.Origin.Approval != nil {
		t.Errorf("origin = %+v, want the target and no approval: a rule allowed the call", read.Origin)
	}
	if got := readSession(t, c, source.ID, session.ID); len(got.Pending) != 0 || len(got.Queued) != 0 {
		t.Errorf("after the resume: pending %+v, queued %+v, want none", got.Pending, got.Queued)
	}

	decided := published.AwaitType(t, chat.ChatInteractionDecided.Type(), session.ID)
	if !strings.Contains(string(decided.Data), pending[0].ID) {
		t.Errorf("interaction.decided = %s, want the sub-agent's call, about the parent session", decided.Data)
	}
	published.AwaitType(t, items.ItemCreated.Type(), out.ItemID)
	for _, e := range published.Received() {
		if e.Type == chat.ChatTurnCommitted.Type() && strings.Contains(string(e.Data), childID) {
			t.Errorf("turn.committed for the child session = %s, want none", e.Data)
		}
	}
}

func TestChat_AChildsCallIDThatCollidesWithTheParentsIsListedUnderTheParentsCallAndDecidedApart(t *testing.T) {
	db := integration.Database(t)
	readArgs := `{"item_id":"0190a5d1-7a2b-7c3d-8e4f-0000000000ff"}`
	endpoint := agentEndpoint(t,
		twoCalls(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")}, modelCall{"call-2", "list", `{}`}),
		toolReply(t, modelCall{"call-2", "read", readArgs}),
		textReply(t, boundFindings),
		textReply(t, "Done."),
	)
	s := integration.Start(t, boundOptions(db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	addRule(t, c, source.ID, `{"tool":"list","effect":"ask"}`)
	addRule(t, c, target.ID, `{"tool":"read","effect":"ask"}`)
	session := createSession(t, c, source.ID)
	published := integration.Subscribe(t, chat.ChatInteractionDecided.Type(), chat.ChatTurnCommitted.Type())

	st := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "go")
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	pending := required(t, events)
	if len(pending) != 2 || pending[0].CallID != "call-2" || pending[0].Name != "list" ||
		pending[1].CallID != "call-1/call-2" || pending[1].Name != "read" || pending[1].Arguments != readArgs {
		t.Fatalf("interactions = %+v, want the parent's call-2 list, then the child's call-2 read listed as call-1/call-2", pending)
	}
	if got := readSession(t, c, source.ID, session.ID).Pending; !reflect.DeepEqual(got, pending) {
		t.Errorf("parent's pending = %+v, want %+v", got, pending)
	}

	resumed := decide(t, s, decisionsOf(source.ID, session.ID),
		chat.Decision{CallID: "call-2", Decision: chat.DecisionApprove},
		chat.Decision{CallID: "call-1/call-2", Decision: chat.DecisionDeny, Note: "not that one"},
	)
	if last := resumed[len(resumed)-1]; last.Type != chat.EventDone {
		t.Fatalf("resumed events = %v, want the answer done", eventNames(resumed))
	}
	if row := interactionRow(t, db, pending[0].ID); row.decision != "approve" {
		t.Errorf("parent's list = %+v, want approved", row)
	}
	row := interactionRow(t, db, pending[1].ID)
	if row.decision != "deny" || row.note == nil || *row.note != "not that one" {
		t.Errorf("child's read = %+v, want denied with its note", row)
	}
	childID, _ := childOf(t, db, session.ID)
	if got := messageRoles(modelMessages(t, endpoint, 3)); !reflect.DeepEqual(got, []string{"system", "user", "assistant", "tool"}) {
		t.Errorf("sub-agent's resumed model call's roles = %v, want its own session with the denied read's output", got)
	}
	if got := countRows(t, db, `SELECT count(*) FROM chat_interaction WHERE session_id = $1 AND decision IS NULL`, childID); got != 0 {
		t.Errorf("child's undecided calls = %d, want none", got)
	}

	decided := decidedEvents(t, published, source.ID, session.ID, 3)
	if len(decided) != 1 {
		t.Fatalf("interaction.decided events = %+v, want one for the response", decided)
	}
	if got, want := decidedIDs(decided[0]), map[string]string{pending[0].ID: "approve", pending[1].ID: "deny"}; !reflect.DeepEqual(got, want) ||
		decided[0].Calls[0].InteractionID != pending[0].ID || decided[0].DecisionID != row.decisionID {
		t.Errorf("interaction.decided = %+v, want the parent's list approved, then the child's read denied, under the response's id", decided[0])
	}
}

func TestChat_TwoChildrensCollidingCallIDsAreDecidedApart(t *testing.T) {
	db := integration.Database(t)
	readArgs := `{"item_id":"0190a5d1-7a2b-7c3d-8e4f-0000000000ff"}`
	endpoint := agentEndpoint(t,
		twoCalls(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")}, modelCall{"call-2", "start_subagent", boundArguments("/meadow")}),
		toolReply(t, modelCall{"k-1", "read", readArgs}),
		toolReply(t, modelCall{"k-1", "read", readArgs}),
		textReply(t, boundFindings),
		textReply(t, boundFindings),
		textReply(t, "Done."),
	)
	s := integration.Start(t, boundOptions(db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	harbor := createContext(t, c, explicit(contexts.Root, "harbor"))
	meadow := createContext(t, c, explicit(contexts.Root, "meadow"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+harbor.ID+`","`+meadow.ID+`"],"effect":"allow"}`)
	addRule(t, c, harbor.ID, `{"tool":"read","effect":"ask"}`)
	addRule(t, c, meadow.ID, `{"tool":"read","effect":"ask"}`)
	session := createSession(t, c, source.ID)
	published := integration.Subscribe(t, chat.ChatInteractionDecided.Type(), chat.ChatTurnCommitted.Type())

	st := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "go")
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	pending := required(t, events)
	if len(pending) != 2 || pending[0].CallID != "call-1/k-1" || pending[1].CallID != "call-2/k-1" {
		t.Fatalf("interactions = %+v, want each child's k-1 under its parent's call", pending)
	}
	if got := readSession(t, c, source.ID, session.ID).Pending; !reflect.DeepEqual(got, pending) {
		t.Errorf("parent's pending = %+v, want %+v", got, pending)
	}
	owners := map[string]string{}
	for _, p := range pending {
		var owner string
		if err := db.Pool.QueryRowContext(t.Context(),
			`SELECT s.context_id::text FROM chat_interaction i JOIN chat_session s ON s.id = i.session_id WHERE i.id = $1`, p.ID,
		).Scan(&owner); err != nil {
			t.Fatalf("read the owner of %s: %v", p.ID, err)
		}
		owners[p.CallID] = owner
	}
	if owners["call-1/k-1"] != harbor.ID || owners["call-2/k-1"] != meadow.ID {
		t.Fatalf("owners = %v, want call-1's child over harbor and call-2's over meadow", owners)
	}

	resumed := decide(t, s, decisionsOf(source.ID, session.ID),
		chat.Decision{CallID: "call-1/k-1", Decision: chat.DecisionApprove},
		chat.Decision{CallID: "call-2/k-1", Decision: chat.DecisionDeny},
	)
	if last := resumed[len(resumed)-1]; last.Type != chat.EventDone {
		t.Fatalf("resumed events = %v, want the answer done", eventNames(resumed))
	}
	if row := interactionRow(t, db, pending[0].ID); row.decision != "approve" {
		t.Errorf("harbor child's read = %+v, want approved", row)
	}
	if row := interactionRow(t, db, pending[1].ID); row.decision != "deny" {
		t.Errorf("meadow child's read = %+v, want denied", row)
	}
	decided := decidedEvents(t, published, source.ID, session.ID, 3)
	if len(decided) != 1 {
		t.Fatalf("interaction.decided events = %+v, want one for the response", decided)
	}
	if got, want := decidedIDs(decided[0]), map[string]string{pending[0].ID: "approve", pending[1].ID: "deny"}; !reflect.DeepEqual(got, want) {
		t.Errorf("interaction.decided = %+v, want both children's reads", decided[0])
	}
}

func TestChat_ABoundAnalysisReusingAnApprovedCallsIDCarriesNoApproval(t *testing.T) {
	db := integration.Database(t)
	endpoint := agentEndpoint(t,
		toolReply(t, modelCall{"call-1", "list", `{}`}),
		toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")}),
		textReply(t, boundFindings),
		textReply(t, "Done."),
	)
	s := integration.Start(t, boundOptions(db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	addRule(t, c, source.ID, `{"tool":"list","effect":"ask"}`)
	session := createSession(t, c, source.ID)

	st := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "go")
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if pending := required(t, events); len(pending) != 1 || pending[0].Name != "list" {
		t.Fatalf("interactions = %+v, want the list", pending)
	}
	resumed := decide(t, s, decisionsOf(source.ID, session.ID), chat.Decision{CallID: "call-1", Decision: chat.DecisionApprove})
	var out boundResult
	for _, e := range resumed {
		if e.Type != chat.EventToolResult {
			continue
		}
		if r := decodeData[chat.ToolResult](t, e); r.Name == "start_subagent" {
			if err := json.Unmarshal([]byte(r.Output), &out); err != nil {
				t.Fatalf("start_subagent output %s: %v", r.Output, err)
			}
		}
	}
	if out.ItemID == "" {
		t.Fatalf("resumed events = %v, want the bound analysis's output %+v", eventNames(resumed), resumed)
	}
	read := webtest.Decode[items.Item](t, c.Get(t, "/api/items/"+out.ItemID), http.StatusOK)
	if read.Origin == nil || read.Origin.Approval != nil {
		t.Errorf("origin = %+v, want no approval: a rule allowed the call, whatever the earlier list's approval", read.Origin)
	}
}

func boundResultOf(t *testing.T, events []sse.Event) boundResult {
	t.Helper()
	for _, e := range events {
		if e.Type != chat.EventToolResult {
			continue
		}
		if r := decodeData[chat.ToolResult](t, e); r.Name == "start_subagent" {
			var out boundResult
			if err := json.Unmarshal([]byte(r.Output), &out); err != nil {
				t.Fatalf("start_subagent output %s: %v", r.Output, err)
			}
			return out
		}
	}
	t.Fatalf("events = %v, want a bound analysis's output", eventNames(events))
	return boundResult{}
}

func TestChat_AlwaysOnABoundAnalysisTakesEffectOverAWholeToolAskOnTheSameContext(t *testing.T) {
	db := integration.Database(t)
	endpoint := agentEndpoint(t,
		toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")}),
		textReply(t, boundFindings),
		textReply(t, "Saved the summary."),
		toolReply(t, modelCall{"call-2", "start_subagent", boundArguments("/harbor")}),
		textReply(t, boundFindings),
		textReply(t, "Saved it again."),
	)
	s := integration.Start(t, boundOptions(db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","effect":"ask"}`)
	session := createSession(t, c, source.ID)

	st := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "summarize the harbor")
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if pending := required(t, events); len(pending) != 1 || pending[0].CallID != "call-1" {
		t.Fatalf("interactions = %+v, want the bound analysis asking", pending)
	}
	resumed := decide(t, s, decisionsOf(source.ID, session.ID), chat.Decision{CallID: "call-1", Decision: chat.DecisionApprove, Always: true})
	if last := resumed[len(resumed)-1]; last.Type != chat.EventDone {
		t.Fatalf("resumed events = %v, want the answer done", eventNames(resumed))
	}
	first := boundResultOf(t, resumed)
	rules := webtest.Decode[chat.ContextRules](t, c.Get(t, rulesOf(source.ID)), http.StatusOK).Rules
	if len(rules) != 2 || rules[1].Argument != "target" || !reflect.DeepEqual(rules[1].Values, []string{target.ID}) || rules[1].Effect != "allow" {
		t.Fatalf("source's rules = %+v, want the whole-tool ask and an allow on the target", rules)
	}

	st = openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "and again")
	events, err = st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if last := events[len(events)-1]; last.Type != chat.EventDone {
		t.Fatalf("events = %v, want the later bound analysis run without stopping", eventNames(events))
	}
	second := boundResultOf(t, events)
	if second.ItemID == "" || second.ItemID == first.ItemID || second.Content != boundFindings {
		t.Errorf("later analysis = %+v, want a new analysis beside %s", second, first.ItemID)
	}
	if got := countRows(t, db, `SELECT count(*) FROM chat_interaction WHERE session_id = $1`, session.ID); got != 1 {
		t.Errorf("interactions = %d, want the first call's alone", got)
	}
}

func TestChat_ABoundAnalysisCallIDReusedAfterTheFirstFinishedRunsInANewChild(t *testing.T) {
	db := integration.Database(t)
	readArgs := `{"item_id":"0190a5d1-7a2b-7c3d-8e4f-0000000000ff"}`
	again := `{"target":"/harbor","instruction":"Summarize the harbor again.","name":"harbor-again.md"}`
	const later = "The harbor still lies north."
	endpoint := agentEndpoint(t,
		toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")}),
		textReply(t, boundFindings),
		textReply(t, "Saved the summary."),
		toolReply(t, modelCall{"call-1", "start_subagent", again}),
		toolReply(t, modelCall{"k-1", "read", readArgs}),
		textReply(t, later),
		textReply(t, "Saved it again."),
	)
	s := integration.Start(t, boundOptions(db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	session := createSession(t, c, source.ID)

	st := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "summarize the harbor")
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if last := events[len(events)-1]; last.Type != chat.EventDone {
		t.Fatalf("events = %v, want the first analysis run", eventNames(events))
	}
	first := boundResultOf(t, events)
	firstChild, _ := childOf(t, db, session.ID)
	firstTurns := turnCount(t, db, firstChild)

	addRule(t, c, target.ID, `{"tool":"read","effect":"ask"}`)
	st = openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "and again")
	events, err = st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	pending := required(t, events)
	if len(pending) != 1 || pending[0].CallID != "call-1/k-1" || pending[0].Name != "read" {
		t.Fatalf("interactions = %+v, want the new child's read under the reused call", pending)
	}
	if got := readSession(t, c, source.ID, session.ID).Pending; !reflect.DeepEqual(got, pending) {
		t.Errorf("parent's pending = %+v, want %+v", got, pending)
	}
	var secondChild string
	if err := db.Pool.QueryRowContext(t.Context(),
		`SELECT id::text FROM chat_session WHERE parent_session_id = $1 AND id <> $2`, session.ID, firstChild,
	).Scan(&secondChild); err != nil {
		t.Fatalf("read the second child session: %v", err)
	}
	if got := countRows(t, db, `SELECT count(*) FROM chat_interaction WHERE id = $1 AND session_id = $2`, pending[0].ID, secondChild); got != 1 {
		t.Errorf("the read's session is not the new child %s", secondChild)
	}
	if got := messageRoles(modelMessages(t, endpoint, 5)); !reflect.DeepEqual(got, []string{"system", "user"}) {
		t.Errorf("new child's first model call's roles = %v, want the system prompt and its own instruction alone", got)
	}

	resumed := decide(t, s, decisionsOf(source.ID, session.ID), chat.Decision{CallID: "call-1/k-1", Decision: chat.DecisionApprove})
	if last := resumed[len(resumed)-1]; last.Type != chat.EventDone {
		t.Fatalf("resumed events = %v, want the answer done", eventNames(resumed))
	}
	second := boundResultOf(t, resumed)
	if second.ItemID == first.ItemID || second.Content != later {
		t.Errorf("second analysis = %+v, want a new one with the new child's answer", second)
	}
	if row := interactionRow(t, db, pending[0].ID); row.decision != "approve" {
		t.Errorf("new child's read = %+v, want approved", row)
	}
	if got := countRows(t, db, `SELECT count(*) FROM chat_session WHERE parent_session_id = $1`, session.ID); got != 2 {
		t.Errorf("child sessions = %d, want one for each call", got)
	}
	if got := turnCount(t, db, firstChild); got != firstTurns {
		t.Errorf("first child's turns = %d, want its %d untouched", got, firstTurns)
	}
	read := webtest.Decode[items.Item](t, c.Get(t, "/api/items/"+first.ItemID), http.StatusOK)
	if read.Name != "harbor.md" || read.Origin == nil || read.Origin.Instruction == nil || *read.Origin.Instruction != "Summarize the harbor." {
		t.Errorf("first analysis = %+v, want it untouched", read)
	}
}

func TestChat_AnInterruptingMessageWhileTheSubAgentWaitsDeniesTheBoundCallAndTheParentAnswersIt(t *testing.T) {
	db := integration.Database(t)
	const text = "Never mind; just say hello."
	endpoint := agentEndpoint(t,
		toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor-quiet")}),
		toolReply(t, modelCall{"sub-1", "list", `{}`}),
		textReply(t, "Hello."),
		textReply(t, "Hello again."),
	)
	s := integration.Start(t, boundOptions(db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "quiet-desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor-quiet"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	addRule(t, c, target.ID, `{"tool":"list","effect":"ask"}`)
	session := createSession(t, c, source.ID)
	published := integration.Subscribe(t, items.ItemCreated.Type(), chat.ChatInteractionDecided.Type(), chat.ChatTurnCommitted.Type())
	path := messagesOf(source.ID, session.ID)

	events, err := openStream(t, t.Context(), s, path, "summarize the harbor files").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	pending := required(t, events)
	if len(pending) != 1 || pending[0].CallID != "call-1/sub-1" {
		t.Fatalf("interactions = %+v, want the sub-agent's list", pending)
	}
	childID, _ := childOf(t, db, session.ID)

	events, err = openMessage(t, t.Context(), s, path, chat.SendMessage{Text: text, Interrupt: true}).rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	want := []string{
		chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := eventNames(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := decodeData[chat.ToolResult](t, events[0]); got.CallID != "call-1" || got.Name != "start_subagent" ||
		got.Output != `{"error":"the person denied the call","note":"Never mind; just say hello."}` {
		t.Errorf("tool_result = %+v, want the parent's bound call denied with the message's text as its note", got)
	}
	if got := messageRoles(modelMessages(t, endpoint, 3)); !reflect.DeepEqual(got, []string{"system", "user", "assistant", "tool", "user"}) {
		t.Errorf("third model call's roles = %v, want the parent's: the bound call's denial, then the message", got)
	}
	row := interactionRow(t, db, pending[0].ID)
	if row.decision != "deny" || row.note == nil || *row.note != text || !row.decided {
		t.Errorf("child's interaction = %+v, want denied with the message's text", row)
	}
	if got := turnCount(t, db, childID); got != 1 {
		t.Errorf("child turns = %d, want the ask alone: the child is not resumed", got)
	}
	if got := countRows(t, db, "SELECT count(*) FROM analysis WHERE session_id = $1", session.ID); got != 0 {
		t.Errorf("analyses = %d, want none", got)
	}
	decided := decidedEvents(t, published, source.ID, session.ID, 3)
	if len(decided) != 1 || !reflect.DeepEqual(decidedIDs(decided[0]), map[string]string{pending[0].ID: chat.DecisionDeny}) {
		t.Errorf("interaction.decided = %+v, want one naming the sub-agent's denied list", decided)
	}
	for _, e := range published.Received() {
		if e.Type == items.ItemCreated.Type() {
			t.Errorf("item.created = %s, want none", e.Data)
		}
	}
	read := readSession(t, c, source.ID, session.ID)
	if len(read.Pending) != 0 || len(read.Turns) != 3 || leased(t, db, session.ID) {
		t.Errorf("after the interrupt: %d pending, %d turns, leased %v, want none, 3, released", len(read.Pending), len(read.Turns), leased(t, db, session.ID))
	}
	c.Post(t, decisionsOf(source.ID, session.ID), chat.Decisions{Decisions: []chat.Decision{{CallID: "call-1/sub-1", Decision: chat.DecisionApprove}}}).
		Expect(t, http.StatusConflict)

	events, err = openStream(t, t.Context(), s, path, "and now?").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if got := eventNames(events); !reflect.DeepEqual(got, []string{chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}) {
		t.Errorf("a plain message afterwards = %v, want it answered: the child no longer holds the session back", got)
	}
}

func TestChat_TheStartSubagentMigrationRenamesTheToolInRulesInteractionsAndTurnsAndItsDownRestoresIt(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	ctx := t.Context()

	ms := data.Migrations().Migrations
	at := slices.IndexFunc(ms, func(m migrate.Migration) bool { return m.Name == "chat_start_subagent" })
	if at < 0 {
		t.Fatal("the migrations hold no chat_start_subagent")
	}
	steps := len(ms) - at
	step := func(n int) {
		t.Helper()
		c.Post(t, "/admin/database/schema/steps", fmt.Sprintf(`{"set":"app","steps":%d}`, n)).Expect(t, http.StatusOK)
	}
	step(-steps)

	contextID, sessionID := uuid.NewV7().String(), uuid.NewV7().String()
	boundRule, listRule, interaction := uuid.NewV7().String(), uuid.NewV7().String(), uuid.NewV7().String()
	turn := func(tool string) string {
		return `[{"type":"message","role":"user","content":[{"type":"input_text","text":"Summarize the harbor."}]},` +
			`{"type":"function_call","call_id":"call-1","name":"` + tool + `","arguments":"{\"target\":\"/harbor\"}"},` +
			`{"type":"function_call","call_id":"call-2","name":"list","arguments":"{}"},` +
			`{"type":"function_call_output","call_id":"call-2","output":"{\"items\":[]}"}]`
	}
	seed := []struct {
		query string
		args  []any
	}{
		{`INSERT INTO context (id, parent_id, name, kind) VALUES ($1, '00000000-0000-0000-0000-000000000000', 'harbor-desk', 'explicit')`, []any{contextID}},
		{`INSERT INTO chat_session (id, context_id, saved) VALUES ($1, $2, true)`, []any{sessionID, contextID}},
		{`INSERT INTO chat_turn (session_id, seq, items) VALUES ($1, 1, $2::jsonb), ($1, 2, $3::jsonb)`, []any{sessionID, turn("bound_analysis"), `[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Done."}]}]`}},
		{`INSERT INTO chat_rule (id, context_id, tool, argument, argument_values, effect) VALUES ($1, $3, 'bound_analysis', 'target', '["` + contextID + `"]', 'allow'), ($2, $3, 'list', NULL, NULL, 'deny')`, []any{boundRule, listRule, contextID}},
		{`INSERT INTO chat_interaction (id, session_id, turn_seq, position, call_id, tool, arguments) VALUES ($1, $2, 1, 0, 'call-1', 'bound_analysis', '{"target":"/harbor"}')`, []any{interaction, sessionID}},
	}
	for _, s := range seed {
		if _, err := db.Pool.ExecContext(ctx, s.query, s.args...); err != nil {
			t.Fatalf("%s: %v", s.query, err)
		}
	}

	stored := func(want string) {
		t.Helper()
		if n := countRows(t, db, `SELECT COUNT(*) FROM chat_rule WHERE id = $1 AND tool = $2 AND argument = 'target'`, boundRule, want); n != 1 {
			t.Errorf("the bound rule's tool is not %s", want)
		}
		if n := countRows(t, db, `SELECT COUNT(*) FROM chat_rule WHERE id = $1 AND tool = 'list'`, listRule); n != 1 {
			t.Error("the list rule's tool changed")
		}
		if n := countRows(t, db, `SELECT COUNT(*) FROM chat_interaction WHERE id = $1 AND tool = $2`, interaction, want); n != 1 {
			t.Errorf("the pending interaction's tool is not %s", want)
		}
		if n := countRows(t, db, `SELECT COUNT(*) FROM chat_turn WHERE session_id = $1 AND seq = 1 AND items = $2::jsonb`, sessionID, turn(want)); n != 1 {
			t.Errorf("the first turn's items do not name %s's call in place, the others unchanged", want)
		}
		if n := countRows(t, db, `SELECT COUNT(*) FROM chat_turn WHERE session_id = $1 AND seq = 2 AND jsonb_array_length(items) = 1`, sessionID); n != 1 {
			t.Error("the second turn's items changed")
		}
	}

	step(steps)
	stored("start_subagent")
	step(-steps)
	stored("bound_analysis")
}
