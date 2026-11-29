//go:build integration

package integration_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/go-web-sdk/webtest"
	"github.com/standards-lab/sqlate/postgres/pgtest"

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

func boundOptions(db *pgtest.Database, endpoint *aitest.Endpoint) integration.Options {
	opts := agentOptions(db, endpoint)
	opts.Env = append(opts.Env, "MIKOSHI_STORAGE_CONTAINER="+bucketName())
	return opts
}

func TestChat_ABoundAnalysisStopsForApprovalAndItsApprovalSavesTheAnalysisInTheTarget(t *testing.T) {
	db := integration.Database(t)
	endpoint := agentEndpoint(t,
		toolReply(t, modelCall{"call-1", "bound_analysis", boundArguments("/harbor-files")}),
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
	if len(pending) != 1 || pending[0].Name != "bound_analysis" || pending[0].Arguments != boundArguments(target.ID) {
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
		toolReply(t, modelCall{"call-1", "bound_analysis", boundArguments("/harbor-files")}),
		toolReply(t, modelCall{"sub-1", "list", `{}`}),
		textReply(t, boundFindings),
		textReply(t, "Saved the summary."),
	)
	s := integration.Start(t, boundOptions(db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor-files"))
	addRule(t, c, source.ID, `{"tool":"bound_analysis","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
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
	if len(pending) != 1 || pending[0].CallID != "sub-1" || pending[0].Name != "list" {
		t.Fatalf("interactions = %+v, want the sub-agent's list", pending)
	}
	if got := readSession(t, c, source.ID, session.ID).Pending; !reflect.DeepEqual(got, pending) {
		t.Errorf("parent's pending = %+v, want the sub-agent's call %+v", got, pending)
	}
	if leased(t, db, session.ID) {
		t.Error("leased after the stop, want released")
	}
	q := queueMessageTo(t, c, messagesOf(source.ID, session.ID), "and the meadow?")

	resumed := decide(t, s, decisionsOf(source.ID, session.ID), chat.Decision{CallID: "sub-1", Decision: chat.DecisionApprove})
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
