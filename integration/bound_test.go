//go:build integration

package integration_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
	"uuid"

	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-ai/protocol"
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

const (
	boundFindings = "The harbor lies north of the meadow."
	harborTask    = "Summarize the harbor."
)

func boundArguments(target string) string {
	return `{"target":"` + target + `","instruction":"` + harborTask + `","name":"harbor.md"}`
}

type mainTurn struct {
	after string
	reply aitest.Reply
}

func isMainRequest(req aitest.ChatRequest) bool {
	return len(req.Messages) > 0 && strings.Contains(req.Messages[0].Text, "start_subagent")
}

func subagentEndpoint(t *testing.T, turns []mainTurn, children map[string][]aitest.Reply) *aitest.Endpoint {
	t.Helper()
	var (
		mu     sync.Mutex
		served = map[string]int{}
	)
	return aitest.Serve(t, aitest.Routes{
		ChatCompletions: func(_ context.Context, req aitest.ChatRequest) aitest.Reply {
			if isMainRequest(req) {
				last := req.Messages[len(req.Messages)-1].Text
				for _, m := range turns {
					if strings.Contains(last, m.after) {
						return m.reply
					}
				}
				return textReply(t, "Done.")
			}
			key := req.Messages[1].Text
			mu.Lock()
			n := served[key]
			served[key]++
			mu.Unlock()
			replies := children[key]
			return replies[min(n, len(replies)-1)]
		},
	})
}

func sentRequests(t *testing.T, endpoint *aitest.Endpoint, main bool) [][]sentMessage {
	t.Helper()
	var out [][]sentMessage
	for _, r := range modelCalls(endpoint) {
		var body struct {
			Messages []sentMessage `json:"messages"`
		}
		if err := json.Unmarshal(r.Body, &body); err != nil {
			t.Fatal(err)
		}
		var system string
		if len(body.Messages) > 0 {
			_ = json.Unmarshal(body.Messages[0].Content, &system)
		}
		if strings.Contains(system, "start_subagent") == main {
			out = append(out, body.Messages)
		}
	}
	return out
}

type subagentResult struct {
	SubagentID string `json:"subagent_id"`
	Target     string `json:"target"`
	Name       string `json:"name"`
	Status     string `json:"status"`
	ItemID     string `json:"item_id"`
	Content    string `json:"content"`
	Error      string `json:"error"`
}

func deliveredResults(t *testing.T, endpoint *aitest.Endpoint) []subagentResult {
	t.Helper()
	var out []subagentResult
	seen := map[string]bool{}
	for _, messages := range sentRequests(t, endpoint, true) {
		for _, m := range messages {
			var text string
			var r subagentResult
			if m.Role != "user" || json.Unmarshal(m.Content, &text) != nil || json.Unmarshal([]byte(text), &r) != nil || r.SubagentID == "" || seen[text] {
				continue
			}
			seen[text] = true
			out = append(out, r)
		}
	}
	return out
}

func finishedOf(t *testing.T, events []sse.Event) []chat.SubagentFinished {
	t.Helper()
	var out []chat.SubagentFinished
	for _, e := range events {
		if e.Type == chat.EventSubagentFinished {
			out = append(out, decodeData[chat.SubagentFinished](t, e))
		}
	}
	return out
}

func startedOf(t *testing.T, events []sse.Event) []chat.SubagentStarted {
	t.Helper()
	var out []chat.SubagentStarted
	for _, e := range events {
		if e.Type == chat.EventSubagentStarted {
			out = append(out, decodeData[chat.SubagentStarted](t, e))
		}
	}
	return out
}

func startOutputOf(t *testing.T, events []sse.Event, callID string) map[string]string {
	t.Helper()
	for _, e := range events {
		if e.Type != chat.EventToolResult {
			continue
		}
		if r := decodeData[chat.ToolResult](t, e); r.CallID == callID && r.Name == "start_subagent" && r.Agent == "" {
			var out map[string]string
			if err := json.Unmarshal([]byte(r.Output), &out); err != nil {
				t.Fatalf("start_subagent output %s: %v", r.Output, err)
			}
			return out
		}
	}
	t.Fatalf("events = %v, want %s's start_subagent output", eventNames(events), callID)
	return nil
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

func boundOptions(t *testing.T, db *pgtest.Database, endpoint *aitest.Endpoint) integration.Options {
	opts := agentOptions(db, endpoint)
	opts.Env = append(opts.Env, "MIKOSHI_STORAGE_CONTAINER="+integration.BucketName(t))
	return opts
}

func TestChat_AStartStopsForApprovalAndItsApprovalStartsTheSubAgentWhoseAnalysisIsSavedInTheTarget(t *testing.T) {
	db := integration.Database(t)
	endpoint := subagentEndpoint(t,
		[]mainTurn{{"summarize the harbor files", toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor-files")})}},
		map[string][]aitest.Reply{harborTask: {textReply(t, boundFindings)}},
	)
	s := integration.Start(t, boundOptions(t, db, endpoint))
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
		t.Fatalf("interactions = %+v, want the start asking, its target named by id", pending)
	}
	if got := countRows(t, db, `SELECT count(*) FROM chat_session WHERE parent_session_id = $1`, session.ID); got != 0 {
		t.Errorf("child sessions before the approval = %d, want none", got)
	}

	resumed := decide(t, s, decisionsOf(source.ID, session.ID), chat.Decision{CallID: "call-1", Decision: chat.DecisionApprove})
	names := eventNames(resumed)
	if names[0] != chat.EventSubagentStarted || names[1] != chat.EventToolResult || names[len(names)-1] != chat.EventDone {
		t.Fatalf("resumed events = %v, want subagent_started, the call's tool_result, and done last", names)
	}
	childID, childContext := childOf(t, db, session.ID)
	if childContext != target.ID {
		t.Errorf("child session's context = %s, want the target %s", childContext, target.ID)
	}
	if got := startOutputOf(t, resumed, "call-1"); !reflect.DeepEqual(got, map[string]string{"subagent_id": childID, "target": target.ID, "name": "harbor.md", "status": "running"}) {
		t.Errorf("start_subagent output = %v, want the child's id, the target, the name, and running", got)
	}
	if got := startedOf(t, resumed); len(got) != 1 || got[0] != (chat.SubagentStarted{Agent: childID, CallID: "call-1", Target: target.ID, Name: "harbor.md"}) {
		t.Errorf("subagent_started = %+v, want the child's", got)
	}
	finished := finishedOf(t, resumed)
	if len(finished) != 1 || finished[0].Agent != childID || finished[0].Status != chat.ChildFinished || finished[0].ItemID == "" {
		t.Fatalf("subagent_finished = %+v, want the child finished with its analysis", finished)
	}
	itemID := finished[0].ItemID
	for _, e := range resumed {
		if e.Type == chat.EventTurnCommitted {
			if d := decodeData[chat.TurnCommitted](t, e); d.Agent != "" && d.Agent != childID {
				t.Errorf("turn_committed agent = %s, want the child's", d.Agent)
			}
		}
	}
	if got := deliveredResults(t, endpoint); len(got) != 1 || got[0] != (subagentResult{SubagentID: childID, Target: target.ID, Name: "harbor.md", Status: "finished", ItemID: itemID, Content: boundFindings}) {
		t.Errorf("results delivered to the main agent = %+v, want the child's", got)
	}
	if got := turnCount(t, db, childID); got != 1 {
		t.Errorf("child turns = %d, want the sub-agent's one model call", got)
	}
	if child := sentRequests(t, endpoint, false); len(child) != 1 || !reflect.DeepEqual(messageRoles(child[0]), []string{"system", "user"}) {
		t.Errorf("sub-agent's model calls = %d, want one with the system prompt and the instruction alone", len(child))
	}
	read := readSession(t, c, source.ID, session.ID)
	if len(read.Children) != 1 {
		t.Fatalf("children = %+v, want the one child", read.Children)
	}
	ch := read.Children[0]
	if ch.ID != childID || ch.CallID != "call-1" || ch.Turn != 1 || ch.Target != target.ID || ch.Name == nil || *ch.Name != "harbor.md" ||
		ch.Status != chat.ChildFinished || ch.ItemID == nil || *ch.ItemID != itemID || ch.StartedAt.IsZero() || ch.EndedAt == nil || ch.EndedAt.Before(ch.StartedAt) {
		t.Errorf("child = %+v, want the finished child with its call, turn, target, name, analysis, and times", ch)
	}
	if leased(t, db, session.ID) {
		t.Error("leased after done, want released")
	}
	listed := webtest.Decode[web.Page[chat.Session]](t, c.Get(t, sessionsOf(target.ID)), http.StatusOK)
	if len(listed.Items) != 0 {
		t.Errorf("target's sessions = %+v, want the child session left out", listed.Items)
	}
	c.Get(t, sessionsOf(target.ID)+"/"+childID).Expect(t, http.StatusNotFound)
	c.Put(t, sessionsOf(target.ID)+"/"+childID+"/saved", nil).Expect(t, http.StatusNotFound)

	childPath := sessionsOf(source.ID) + "/" + session.ID + "/children/"
	transcript := webtest.Decode[chat.ChildTranscript](t, c.Get(t, childPath+childID), http.StatusOK)
	if !reflect.DeepEqual(transcript.Child, ch) {
		t.Errorf("child read = %+v, want the session read's child %+v", transcript.Child, ch)
	}
	if len(transcript.Turns) != 1 {
		t.Fatalf("child turns = %+v, want the sub-agent's one turn", transcript.Turns)
	}
	turn, err := json.Marshal(transcript.Turns[0].Items)
	if err != nil {
		t.Fatal(err)
	}
	if transcript.Turns[0].Seq != 1 || !bytes.Contains(turn, []byte(boundFindings)) ||
		transcript.Turns[0].Citations == nil || len(transcript.Turns[0].Citations) != 0 {
		t.Errorf("child turns = %+v, want the sub-agent's one turn answering its findings, citing nothing", transcript.Turns)
	}
	c.Get(t, sessionsOf(target.ID)+"/"+session.ID+"/children/"+childID).Expect(t, http.StatusNotFound)
	c.Get(t, childPath+session.ID).Expect(t, http.StatusNotFound)
	c.Get(t, sessionsOf(target.ID)+"/"+childID+"/children/"+childID).Expect(t, http.StatusNotFound)

	row := interactionRow(t, db, pending[0].ID)
	item := webtest.Decode[items.Item](t, c.Get(t, "/api/items/"+itemID), http.StatusOK)
	o := item.Origin
	if item.Name != "harbor.md" || item.MediaType != "text/markdown; charset=utf-8" || o == nil ||
		o.ContextID != source.ID || o.TargetContextID != target.ID || o.SessionID != session.ID || o.TurnSeq != nil ||
		o.Model == "" || o.SystemPrompt == nil || o.Messages != nil || o.Instruction == nil || *o.Instruction != harborTask ||
		o.Schema != nil {
		t.Fatalf("read = %+v with origin %+v, want harbor.md, markdown, the third origin shape", item, o)
	}
	if strings.Contains(*o.SystemPrompt, "start_subagent") {
		t.Errorf("origin system prompt = %q, want the sub-agent's, without the main agent's paragraph", *o.SystemPrompt)
	}
	if a := o.Approval; a == nil || a.DecisionID != row.decisionID || a.RequestID != row.requestID || a.DecidedAt.IsZero() ||
		time.Since(a.DecidedAt) > time.Minute {
		t.Errorf("approval = %+v, want the decision %s under request %s", o.Approval, row.decisionID, row.requestID)
	}
	if got := countRows(t, db, `SELECT count(*) FROM context_item WHERE context_id = $1 AND item_id = $2`, target.ID, itemID); got != 1 {
		t.Errorf("references in the target = %d, want the analysis placed there", got)
	}
	if got := countRows(t, db, `SELECT count(*) FROM context_item WHERE context_id = $1`, source.ID); got != 0 {
		t.Errorf("references in the source = %d, want none", got)
	}

	e := published.AwaitType(t, items.ItemCreated.Type(), itemID)
	var data items.ItemData
	if err := json.Unmarshal(e.Data, &data); err != nil {
		t.Fatalf("item.created data %s: %v", e.Data, err)
	}
	if data.Origin == nil || data.Origin.ContextID != source.ID || data.Origin.TargetContextID != target.ID ||
		data.Origin.SessionID != session.ID || data.Origin.Approval == nil || data.Origin.Approval.DecisionID != row.decisionID ||
		data.Origin.Approval.RequestID != row.requestID {
		t.Errorf("item.created = %s, want the source, the target, the session, and the approval", e.Data)
	}
	for _, never := range []string{harborTask, "system_prompt", "instruction", "approver"} {
		if bytes.Contains(e.Data, []byte(never)) {
			t.Errorf("item.created data = %s, want no %q", e.Data, never)
		}
	}
	published.AwaitType(t, items.ContextItemAdded.Type(), target.ID)

	c.Delete(t, "/api/contexts/"+source.ID).Expect(t, http.StatusNoContent)
	if got := countRows(t, db, `SELECT count(*) FROM chat_session WHERE id = $1`, childID); got != 0 {
		t.Errorf("child sessions after the parent's deletion = %d, want it deleted with its parent", got)
	}
	if got := countRows(t, db, `SELECT count(*) FROM item WHERE id = $1`, itemID); got != 1 {
		t.Errorf("analyses after the parent's deletion = %d, want the analysis standing", got)
	}
}

func TestChat_TwoSubAgentsRunAtOnceAndEachSavesItsAnalysis(t *testing.T) {
	db := integration.Database(t)
	const meadowTask = "Summarize the meadow."
	meadow := `{"target":"/meadow","instruction":"` + meadowTask + `","name":"meadow.md"}`
	release := make(chan struct{})
	var once sync.Once
	var mu sync.Mutex
	arrived := 0
	endpoint := aitest.Serve(t, aitest.Routes{
		ChatCompletions: func(ctx context.Context, req aitest.ChatRequest) aitest.Reply {
			if isMainRequest(req) {
				if last := req.Messages[len(req.Messages)-1].Text; strings.Contains(last, "both") {
					return twoCalls(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")}, modelCall{"call-2", "start_subagent", meadow})
				}
				return textReply(t, "Done.")
			}
			mu.Lock()
			arrived++
			if arrived == 2 {
				once.Do(func() { close(release) })
			}
			mu.Unlock()
			select {
			case <-release:
			case <-ctx.Done():
			}
			return textReply(t, boundFindings)
		},
	})
	s := integration.Start(t, boundOptions(t, db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	harbor := createContext(t, c, explicit(contexts.Root, "harbor"))
	meadowContext := createContext(t, c, explicit(contexts.Root, "meadow"))
	for _, target := range []string{harbor.ID, meadowContext.ID} {
		addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target+`"],"effect":"allow"}`)
	}
	session := createSession(t, c, source.ID)

	events, err := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "summarize both").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	names := eventNames(events)
	if names[len(names)-1] != chat.EventDone {
		t.Fatalf("events = %v, want done last", names)
	}
	if started := startedOf(t, events); len(started) != 2 {
		t.Fatalf("subagent_started = %+v, want two", started)
	}
	last := slices.Index(names, chat.EventSubagentStarted)
	for i, n := range names {
		if n == chat.EventSubagentStarted {
			last = i
		}
	}
	if first := slices.Index(names, chat.EventSubagentFinished); first < 0 || last > first {
		t.Fatalf("events = %v, want both subagent_started before either subagent_finished", names)
	}
	finished := finishedOf(t, events)
	if len(finished) != 2 || finished[0].Status != chat.ChildFinished || finished[1].Status != chat.ChildFinished || finished[0].ItemID == finished[1].ItemID {
		t.Errorf("subagent_finished = %+v, want both finished, each with its analysis", finished)
	}
	read := readSession(t, c, source.ID, session.ID)
	if len(read.Children) != 2 || read.Children[0].CallID != "call-1" || read.Children[1].CallID != "call-2" ||
		read.Children[0].Target != harbor.ID || read.Children[1].Target != meadowContext.ID {
		t.Errorf("children = %+v, want the harbor's and the meadow's, in start order", read.Children)
	}
	if got := deliveredResults(t, endpoint); len(got) != 2 {
		t.Errorf("results delivered = %+v, want both", got)
	}
}

func pausedOf(t *testing.T, events []sse.Event) []chat.SubagentPaused {
	t.Helper()
	var out []chat.SubagentPaused
	for _, e := range events {
		if e.Type == chat.EventSubagentPaused {
			out = append(out, decodeData[chat.SubagentPaused](t, e))
		}
	}
	return out
}

func childStatus(t *testing.T, db *pgtest.Database, id string) (status string, held int) {
	t.Helper()
	err := db.Pool.QueryRowContext(t.Context(),
		`SELECT status, (SELECT count(*) FROM chat_child_result WHERE session_id = $1) FROM chat_session WHERE id = $1`, id,
	).Scan(&status, &held)
	if err != nil {
		t.Fatalf("read child %s: %v", id, err)
	}
	return status, held
}

func TestChat_AnAskInTheSubAgentPausesItAloneAndTheDecisionsRouteResumesIt(t *testing.T) {
	db := integration.Database(t)
	const held = "Look at the lighthouse too."
	endpoint := subagentEndpoint(t,
		[]mainTurn{{"summarize the harbor files", toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor-files")})}},
		map[string][]aitest.Reply{harborTask: {toolReply(t, modelCall{"sub-1", "list", `{}`}), textReply(t, boundFindings)}},
	)
	s := integration.Start(t, boundOptions(t, db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor-files"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	addRule(t, c, target.ID, `{"tool":"list","effect":"ask"}`)
	session := createSession(t, c, source.ID)
	published := integration.Subscribe(t, items.ItemCreated.Type(), chat.ChatInteractionDecided.Type())

	events, err := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "summarize the harbor files").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	pending := required(t, events)
	childID, _ := childOf(t, db, session.ID)
	if len(pending) != 1 || pending[0].CallID != "call-1/sub-1" || pending[0].Name != "list" {
		t.Fatalf("interactions = %+v, want the sub-agent's list as call-1/sub-1", pending)
	}
	if got := pausedOf(t, events); len(got) != 1 || got[0].Agent != childID || !reflect.DeepEqual(got[0].Interactions, pending) {
		t.Errorf("subagent_paused = %+v, want the child and its list as interaction_required lists it", got)
	}
	if got := finishedOf(t, events); len(got) != 0 {
		t.Errorf("subagent_finished = %+v, want none: the child paused", got)
	}
	read := readSession(t, c, source.ID, session.ID)
	if !reflect.DeepEqual(read.Pending, pending) || len(read.Children) != 1 || read.Children[0].Status != chat.ChildPaused || read.Children[0].EndedAt != nil {
		t.Fatalf("read = pending %+v, children %+v, want the list pending and the child paused", read.Pending, read.Children)
	}
	if leased(t, db, session.ID) {
		t.Error("leased after the stop, want released")
	}
	q := queueMessageTo(t, c, messagesOf(source.ID, session.ID), "and the meadow?")
	h := queueTo(t, c, messagesOf(source.ID, session.ID), chat.SendMessage{Text: held, To: childID})

	resumed := decide(t, s, decisionsOf(source.ID, session.ID), chat.Decision{CallID: "call-1/sub-1", Decision: chat.DecisionApprove})
	if last := resumed[len(resumed)-1]; last.Type != chat.EventDone {
		t.Fatalf("resumed events = %v, want the answer done", eventNames(resumed))
	}
	if got := startedOf(t, resumed); len(got) != 1 || got[0] != (chat.SubagentStarted{Agent: childID, CallID: "call-1", Target: target.ID, Name: "harbor.md"}) {
		t.Errorf("subagent_started = %+v, want the paused child resumed under its start call", got)
	}
	finished := finishedOf(t, resumed)
	if len(finished) != 1 || finished[0].Agent != childID || finished[0].Status != chat.ChildFinished || finished[0].ItemID == "" {
		t.Fatalf("subagent_finished = %+v, want the child finished with its analysis", finished)
	}
	var taken []chat.MessageStarted
	for _, e := range resumed {
		if e.Type == chat.EventMessageStarted {
			taken = append(taken, decodeData[chat.MessageStarted](t, e))
		}
	}
	if len(taken) != 2 || taken[0] != (chat.MessageStarted{ID: h.ID, Text: held, Agent: childID}) || taken[1].ID != q.ID || taken[1].Agent != "" {
		t.Errorf("messages started = %+v, want the held message taken by the child after the decisions, then the main agent's", taken)
	}
	child := sentRequests(t, endpoint, false)
	if len(child) != 2 || !reflect.DeepEqual(messageRoles(child[1]), []string{"system", "user", "assistant", "tool", "user"}) {
		t.Fatalf("child's model calls = %d, want its resumed call with the approved list's output, then the held message", len(child))
	}
	if results := deliveredResults(t, endpoint); len(results) != 1 || results[0].SubagentID != childID || results[0].Status != "finished" || results[0].Content != boundFindings {
		t.Errorf("results = %+v, want the resumed child's", results)
	}
	if row := interactionRow(t, db, pending[0].ID); row.decision != "approve" {
		t.Errorf("child's interaction = %+v, want approved", row)
	}
	read = readSession(t, c, source.ID, session.ID)
	if len(read.Pending) != 0 || len(read.Queued) != 0 || read.Children[0].Status != chat.ChildFinished || read.Children[0].ItemID == nil || *read.Children[0].ItemID != finished[0].ItemID {
		t.Errorf("after the resume: pending %+v, queued %+v, children %+v, want none, none, and the child finished", read.Pending, read.Queued, read.Children)
	}
	decided := published.AwaitType(t, chat.ChatInteractionDecided.Type(), session.ID)
	if !strings.Contains(string(decided.Data), pending[0].ID) {
		t.Errorf("interaction.decided = %s, want the sub-agent's call, about the parent session", decided.Data)
	}
	published.AwaitType(t, items.ItemCreated.Type(), finished[0].ItemID)
}

func TestChat_AChildsCallIDThatCollidesWithTheMainAgentsIsListedUnderItsStartCallAndDecidedApart(t *testing.T) {
	db := integration.Database(t)
	readArgs := `{"item_id":"0190a5d1-7a2b-7c3d-8e4f-0000000000ff"}`
	endpoint := subagentEndpoint(t,
		[]mainTurn{{"go", twoCalls(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")}, modelCall{"call-2", "list", `{}`})}},
		map[string][]aitest.Reply{harborTask: {toolReply(t, modelCall{"call-2", "read", readArgs}), textReply(t, boundFindings)}},
	)
	s := integration.Start(t, boundOptions(t, db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	addRule(t, c, source.ID, `{"tool":"list","effect":"ask"}`)
	addRule(t, c, target.ID, `{"tool":"read","effect":"ask"}`)
	session := createSession(t, c, source.ID)
	published := integration.Subscribe(t, chat.ChatInteractionDecided.Type())

	events, err := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "go").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	pending := required(t, events)
	if len(pending) != 2 || pending[0].CallID != "call-2" || pending[0].Name != "list" ||
		pending[1].CallID != "call-1/call-2" || pending[1].Name != "read" || pending[1].Arguments != readArgs {
		t.Fatalf("interactions = %+v, want the main agent's call-2 list, then the child's call-2 read listed as call-1/call-2", pending)
	}
	if asker, _ := childOf(t, db, session.ID); pending[0].Agent != nil || pending[1].Agent == nil || *pending[1].Agent != asker {
		t.Errorf("agents = %v, %v, want none for the main agent's call and the child's id for its own", pending[0].Agent, pending[1].Agent)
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
	if first := resumed[0]; first.Type != chat.EventToolResult || decodeData[chat.ToolResult](t, first).CallID != "call-2" || decodeData[chat.ToolResult](t, first).Agent != "" {
		t.Errorf("first resumed event = %s %s, want the main agent's list", first.Type, first.Data)
	}
	if row := interactionRow(t, db, pending[0].ID); row.decision != "approve" {
		t.Errorf("parent's list = %+v, want approved", row)
	}
	row := interactionRow(t, db, pending[1].ID)
	if row.decision != "deny" || row.note == nil || *row.note != "not that one" {
		t.Errorf("child's read = %+v, want denied with its note", row)
	}
	child := sentRequests(t, endpoint, false)
	if len(child) != 2 || !reflect.DeepEqual(messageRoles(child[1]), []string{"system", "user", "assistant", "tool"}) {
		t.Errorf("child's model calls = %d, want its resumed call over its own session with the denied read's output", len(child))
	}
	childID, _ := childOf(t, db, session.ID)
	if status, _ := childStatus(t, db, childID); status != "finished" {
		t.Errorf("child = %s, want finished", status)
	}
	decided := published.AwaitType(t, chat.ChatInteractionDecided.Type(), session.ID)
	var data chat.InteractionDecidedData
	if err := json.Unmarshal(decided.Data, &data); err != nil {
		t.Fatal(err)
	}
	if len(data.Calls) != 2 || data.Calls[0].InteractionID != pending[0].ID || data.Calls[0].Decision != "approve" ||
		data.Calls[1].InteractionID != pending[1].ID || data.Calls[1].Decision != "deny" || data.DecisionID != row.decisionID {
		t.Errorf("interaction.decided = %+v, want the main agent's list approved, then the child's read denied, under the response's id", data)
	}
}

func TestChat_TwoChildrensCollidingCallIDsAreDecidedApart(t *testing.T) {
	db := integration.Database(t)
	const meadowTask = "Summarize the meadow."
	readArgs := `{"item_id":"0190a5d1-7a2b-7c3d-8e4f-0000000000ff"}`
	meadowArgs := `{"target":"/meadow","instruction":"` + meadowTask + `","name":"meadow.md"}`
	endpoint := subagentEndpoint(t,
		[]mainTurn{{"go", twoCalls(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")}, modelCall{"call-2", "start_subagent", meadowArgs})}},
		map[string][]aitest.Reply{
			harborTask: {toolReply(t, modelCall{"k-1", "read", readArgs}), textReply(t, boundFindings)},
			meadowTask: {toolReply(t, modelCall{"k-1", "read", readArgs}), textReply(t, boundFindings)},
		},
	)
	s := integration.Start(t, boundOptions(t, db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	harbor := createContext(t, c, explicit(contexts.Root, "harbor"))
	meadow := createContext(t, c, explicit(contexts.Root, "meadow"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+harbor.ID+`","`+meadow.ID+`"],"effect":"allow"}`)
	addRule(t, c, harbor.ID, `{"tool":"read","effect":"ask"}`)
	addRule(t, c, meadow.ID, `{"tool":"read","effect":"ask"}`)
	session := createSession(t, c, source.ID)

	events, err := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "go").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	pending := required(t, events)
	if len(pending) != 2 || pending[0].CallID != "call-1/k-1" || pending[1].CallID != "call-2/k-1" {
		t.Fatalf("interactions = %+v, want each child's k-1 under its start call, in start order", pending)
	}
	paused := pausedOf(t, events)
	if len(paused) != 2 {
		t.Fatalf("subagent_paused = %+v, want both children paused", paused)
	}
	for _, p := range paused {
		if len(p.Interactions) != 1 || p.Interactions[0].Agent == nil || *p.Interactions[0].Agent != p.Agent {
			t.Errorf("subagent_paused = %+v, want its call naming the sub-agent that paused", p)
		}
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
	if got := finishedOf(t, resumed); len(got) != 2 {
		t.Errorf("subagent_finished = %+v, want both children finished", got)
	}
	if row := interactionRow(t, db, pending[0].ID); row.decision != "approve" {
		t.Errorf("harbor child's read = %+v, want approved", row)
	}
	if row := interactionRow(t, db, pending[1].ID); row.decision != "deny" {
		t.Errorf("meadow child's read = %+v, want denied", row)
	}
	if results := deliveredResults(t, endpoint); len(results) != 2 {
		t.Errorf("results = %+v, want both children's, taken by the main agent with no ask of its own", results)
	}
}

func TestChat_AnInterruptingMessageWhileASubAgentIsPausedDeniesItsAskAndTheSubAgentGoesOn(t *testing.T) {
	db := integration.Database(t)
	const text = "Never mind the listing; just say hello."
	endpoint := subagentEndpoint(t,
		[]mainTurn{{"summarize the harbor files", toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor-files")})}},
		map[string][]aitest.Reply{harborTask: {toolReply(t, modelCall{"sub-1", "list", `{}`}), textReply(t, boundFindings)}},
	)
	s := integration.Start(t, boundOptions(t, db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor-files"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	addRule(t, c, target.ID, `{"tool":"list","effect":"ask"}`)
	session := createSession(t, c, source.ID)

	events, err := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "summarize the harbor files").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	pending := required(t, events)

	answered, err := openMessage(t, t.Context(), s, messagesOf(source.ID, session.ID), chat.SendMessage{Text: text, Interrupt: true}).rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if last := answered[len(answered)-1]; last.Type != chat.EventDone {
		t.Fatalf("events = %v, want the answer done", eventNames(answered))
	}
	childID, _ := childOf(t, db, session.ID)
	var denied bool
	for _, e := range answered {
		if e.Type == chat.EventToolResult {
			r := decodeData[chat.ToolResult](t, e)
			denied = denied || r.Agent == childID && r.CallID == "sub-1" && strings.Contains(r.Output, text)
		}
	}
	if !denied {
		t.Errorf("events = %v, want the child's list denied with the message's text", eventNames(answered))
	}
	row := interactionRow(t, db, pending[0].ID)
	if row.decision != "deny" || row.note == nil || *row.note != text {
		t.Errorf("child's list = %+v, want denied with the message's text", row)
	}
	if got := finishedOf(t, answered); len(got) != 1 || got[0].Status != chat.ChildFinished {
		t.Errorf("subagent_finished = %+v, want the child gone on to finish", got)
	}
	var took bool
	for _, messages := range sentRequests(t, endpoint, true) {
		for _, m := range messages {
			var content string
			took = took || m.Role == "user" && json.Unmarshal(m.Content, &content) == nil && content == text
		}
	}
	if !took {
		t.Error("the main agent never took the interrupting message")
	}
	if read := readSession(t, c, source.ID, session.ID); len(read.Pending) != 0 || len(read.Queued) != 0 {
		t.Errorf("after the interrupt: pending %+v, queued %+v, want none", read.Pending, read.Queued)
	}
}

func TestChat_ADisconnectCutsOffARunningSubAgentWhichTheNextAnswerMarksStoppedAndDeliversFirst(t *testing.T) {
	db := integration.Database(t)
	gate := new(aitest.Gate)
	endpoint := gatedSubagentEndpoint(t, gate,
		func(last string) aitest.Reply {
			if strings.Contains(last, "summarize the harbor files") {
				return toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor-files")})
			}
			return textReply(t, "Waiting.")
		},
		[]aitest.Reply{textReply(t, boundFindings)},
	)
	s := integration.Start(t, boundOptions(t, db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor-files"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	session := createSession(t, c, source.ID)
	path := messagesOf(source.ID, session.ID)

	reqCtx, cancel := context.WithCancel(t.Context())
	st := openStream(t, reqCtx, s, path, "summarize the harbor files")
	until(t, st, mainTurnCommitted(t, 2))
	gate.Await(t, 1)
	cancel()
	processtest.WaitFor(t, "the lease released", func() bool { return !leased(t, db, session.ID) })
	childID, _ := childOf(t, db, session.ID)
	if status, held := childStatus(t, db, childID); status != "running" || held != 0 {
		t.Fatalf("child after the cut = %s, %d held, want left running, holding nothing", status, held)
	}

	events, err := openStream(t, t.Context(), s, path, "what happened?").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if last := events[len(events)-1]; last.Type != chat.EventDone {
		t.Fatalf("events = %v, want done", eventNames(events))
	}
	if status, held := childStatus(t, db, childID); status != "stopped" || held != 0 {
		t.Errorf("child = %s, %d held, want stopped, its result delivered", status, held)
	}
	main := sentRequests(t, endpoint, true)
	last := main[len(main)-1]
	var first, second string
	_ = json.Unmarshal(last[len(last)-2].Content, &first)
	_ = json.Unmarshal(last[len(last)-1].Content, &second)
	var result subagentResult
	if err := json.Unmarshal([]byte(first), &result); err != nil || result.SubagentID != childID || result.Status != "stopped" || !strings.Contains(result.Error, "cut off") || second != "what happened?" {
		t.Errorf("last model call ends %q, %q, want the stopped result ahead of the message", first, second)
	}
	read := readSession(t, c, source.ID, session.ID)
	if len(read.Children) != 1 || read.Children[0].Status != chat.ChildStopped || read.Children[0].EndedAt == nil {
		t.Errorf("children = %+v, want the child stopped, ended", read.Children)
	}
}

func TestChat_ADisconnectAfterASubAgentFinishesLeavesItsResultForTheNextAnswerWhichDeliversItOnce(t *testing.T) {
	db := integration.Database(t)
	gate := new(aitest.Gate)
	start := toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor-files")})
	waiting, answered, findings := textReply(t, "Waiting."), textReply(t, "It finished."), textReply(t, boundFindings)
	endpoint := aitest.Serve(t, aitest.Routes{
		ChatCompletions: func(ctx context.Context, req aitest.ChatRequest) aitest.Reply {
			if !isMainRequest(req) {
				_ = gate.Wait(ctx)
				return findings
			}
			last := req.Messages[len(req.Messages)-1]
			switch {
			case strings.Contains(last.Text, "summarize the harbor files"):
				return start
			case last.Role == "user" && strings.Contains(last.Text, `"subagent_id"`):
				<-ctx.Done()
				return waiting
			case last.Text == "what happened?":
				return answered
			}
			return waiting
		},
	})
	s := integration.Start(t, boundOptions(t, db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor-files"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	session := createSession(t, c, source.ID)
	path := messagesOf(source.ID, session.ID)

	reqCtx, cancel := context.WithCancel(t.Context())
	st := openStream(t, reqCtx, s, path, "summarize the harbor files")
	until(t, st, mainTurnCommitted(t, 2))
	gate.Open()
	until(t, st, func(e sse.Event) bool { return e.Type == chat.EventSubagentFinished })
	cancel()
	processtest.WaitFor(t, "the lease released", func() bool { return !leased(t, db, session.ID) })
	childID, _ := childOf(t, db, session.ID)
	if status, held := childStatus(t, db, childID); status != "finished" || held != 1 {
		t.Fatalf("child after the cut = %s, %d held, want finished, holding its result", status, held)
	}

	events, err := openStream(t, t.Context(), s, path, "what happened?").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if last := events[len(events)-1]; last.Type != chat.EventDone {
		t.Fatalf("events = %v, want done", eventNames(events))
	}
	if status, held := childStatus(t, db, childID); status != "finished" || held != 0 {
		t.Errorf("child = %s, %d held, want finished, its result delivered", status, held)
	}
	main := sentRequests(t, endpoint, true)
	last := main[len(main)-1]
	var taken []subagentResult
	for _, m := range last {
		var text string
		var r subagentResult
		if m.Role == "user" && json.Unmarshal(m.Content, &text) == nil && json.Unmarshal([]byte(text), &r) == nil && r.SubagentID != "" {
			taken = append(taken, r)
		}
	}
	if len(taken) != 1 || taken[0].SubagentID != childID || taken[0].Status != "finished" || taken[0].Content != boundFindings {
		t.Errorf("results in the last model call = %+v, want the finished result once", taken)
	}
	var first, second string
	_ = json.Unmarshal(last[len(last)-2].Content, &first)
	_ = json.Unmarshal(last[len(last)-1].Content, &second)
	if !strings.Contains(first, `"status":"finished"`) || second != "what happened?" {
		t.Errorf("last model call ends %q, %q, want the held result ahead of the message", first, second)
	}
}

func TestChat_AStartReusingAnApprovedCallsIDCarriesNoApproval(t *testing.T) {
	db := integration.Database(t)
	endpoint := subagentEndpoint(t,
		[]mainTurn{
			{"list the desk", toolReply(t, modelCall{"call-1", "list", `{}`})},
			{`"items"`, toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")})},
		},
		map[string][]aitest.Reply{harborTask: {textReply(t, boundFindings)}},
	)
	s := integration.Start(t, boundOptions(t, db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	addRule(t, c, source.ID, `{"tool":"list","effect":"ask"}`)
	session := createSession(t, c, source.ID)

	events, err := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "list the desk").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if pending := required(t, events); len(pending) != 1 || pending[0].Name != "list" {
		t.Fatalf("interactions = %+v, want the list", pending)
	}
	resumed := decide(t, s, decisionsOf(source.ID, session.ID), chat.Decision{CallID: "call-1", Decision: chat.DecisionApprove})
	finished := finishedOf(t, resumed)
	if len(finished) != 1 || finished[0].ItemID == "" {
		t.Fatalf("resumed events = %v, want the sub-agent finished with its analysis", eventNames(resumed))
	}
	read := webtest.Decode[items.Item](t, c.Get(t, "/api/items/"+finished[0].ItemID), http.StatusOK)
	if read.Origin == nil || read.Origin.Approval != nil {
		t.Errorf("origin = %+v, want no approval: a rule allowed the call, whatever the earlier list's approval", read.Origin)
	}
}

func TestChat_AlwaysOnAStartTakesEffectOverAWholeToolAskOnTheSameContext(t *testing.T) {
	db := integration.Database(t)
	endpoint := subagentEndpoint(t,
		[]mainTurn{
			{"summarize the harbor", toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")})},
			{"and again", toolReply(t, modelCall{"call-2", "start_subagent", boundArguments("/harbor")})},
		},
		map[string][]aitest.Reply{harborTask: {textReply(t, boundFindings)}},
	)
	s := integration.Start(t, boundOptions(t, db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","effect":"ask"}`)
	session := createSession(t, c, source.ID)

	events, err := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "summarize the harbor").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if pending := required(t, events); len(pending) != 1 || pending[0].CallID != "call-1" {
		t.Fatalf("interactions = %+v, want the start asking", pending)
	}
	resumed := decide(t, s, decisionsOf(source.ID, session.ID), chat.Decision{CallID: "call-1", Decision: chat.DecisionApprove, Always: true})
	if last := resumed[len(resumed)-1]; last.Type != chat.EventDone {
		t.Fatalf("resumed events = %v, want the answer done", eventNames(resumed))
	}
	first := finishedOf(t, resumed)
	rules := webtest.Decode[chat.ContextRules](t, c.Get(t, rulesOf(source.ID)), http.StatusOK).Rules
	if len(rules) != 2 || rules[1].Argument != "target" || !reflect.DeepEqual(rules[1].Values, []string{target.ID}) || rules[1].Effect != "allow" {
		t.Fatalf("source's rules = %+v, want the whole-tool ask and an allow on the target", rules)
	}

	events, err = openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "and again").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if last := events[len(events)-1]; last.Type != chat.EventDone {
		t.Fatalf("events = %v, want the later start run without stopping", eventNames(events))
	}
	second := finishedOf(t, events)
	if len(first) != 1 || len(second) != 1 || second[0].ItemID == "" || second[0].ItemID == first[0].ItemID {
		t.Errorf("analyses = %+v then %+v, want a new analysis beside the first", first, second)
	}
	if got := countRows(t, db, `SELECT count(*) FROM chat_interaction WHERE session_id = $1`, session.ID); got != 1 {
		t.Errorf("interactions = %d, want the first call's alone", got)
	}
}

func TestChat_AStartCallIDReusedAfterTheFirstFinishedRunsInANewChild(t *testing.T) {
	db := integration.Database(t)
	const againTask = "Summarize the harbor again."
	again := `{"target":"/harbor","instruction":"` + againTask + `","name":"harbor-again.md"}`
	const later = "The harbor still lies north."
	endpoint := subagentEndpoint(t,
		[]mainTurn{
			{"summarize the harbor", toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")})},
			{"and again", toolReply(t, modelCall{"call-1", "start_subagent", again})},
		},
		map[string][]aitest.Reply{harborTask: {textReply(t, boundFindings)}, againTask: {textReply(t, later)}},
	)
	s := integration.Start(t, boundOptions(t, db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	session := createSession(t, c, source.ID)

	events, err := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "summarize the harbor").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	first := finishedOf(t, events)
	firstChild, _ := childOf(t, db, session.ID)
	firstTurns := turnCount(t, db, firstChild)

	events, err = openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "and again").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	second := finishedOf(t, events)
	if len(first) != 1 || len(second) != 1 || second[0].ItemID == first[0].ItemID || second[0].Agent == firstChild {
		t.Fatalf("finished = %+v then %+v, want a new child with a new analysis", first, second)
	}
	children := readSession(t, c, source.ID, session.ID).Children
	if len(children) != 2 || children[0].ID != firstChild || children[1].ID != second[0].Agent ||
		children[0].CallID != "call-1" || children[1].CallID != "call-1" || children[1].Turn <= children[0].Turn {
		t.Errorf("children = %+v, want one for each call, the later in its own turn", children)
	}
	if got := turnCount(t, db, firstChild); got != firstTurns {
		t.Errorf("first child's turns = %d, want its %d untouched", got, firstTurns)
	}
	read := webtest.Decode[items.Item](t, c.Get(t, "/api/items/"+first[0].ItemID), http.StatusOK)
	if read.Name != "harbor.md" || read.Origin == nil || read.Origin.Instruction == nil || *read.Origin.Instruction != harborTask {
		t.Errorf("first analysis = %+v, want it untouched", read)
	}
}

func TestChat_TheChildStatusMigrationMarksStoredChildrenAndItsDownDropsTheColumns(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	ctx := t.Context()

	ms := data.Migrations().Migrations
	at := slices.IndexFunc(ms, func(m migrate.Migration) bool { return m.Name == "chat_session_child_status" })
	if at < 0 {
		t.Fatal("the migrations hold no chat_session_child_status")
	}
	steps := len(ms) - at
	step := func(n int) {
		t.Helper()
		c.Post(t, "/admin/database/schema/steps", fmt.Sprintf(`{"set":"app","steps":%d}`, n)).Expect(t, http.StatusOK)
	}
	step(-steps)

	contextID, parentID, doneID, waitingID := uuid.NewV7().String(), uuid.NewV7().String(), uuid.NewV7().String(), uuid.NewV7().String()
	call := func(id, name string) string {
		return `{"type":"function_call","call_id":"` + id + `","name":"start_subagent","arguments":"{\"target\":\"` + contextID +
			`\",\"instruction\":\"x\",\"name\":\"` + name + `\"}"}`
	}
	seed := []struct {
		query string
		args  []any
	}{
		{`INSERT INTO context (id, parent_id, name, kind) VALUES ($1, '00000000-0000-0000-0000-000000000000', 'harbor-desk', 'explicit')`, []any{contextID}},
		{`INSERT INTO chat_session (id, context_id) VALUES ($1, $2)`, []any{parentID, contextID}},
		{`INSERT INTO chat_turn (session_id, seq, items) VALUES ($1, 1, $2::jsonb)`, []any{parentID,
			`[` + call("call-1", "done.md") + `,{"type":"function_call_output","call_id":"call-1","output":"{}"},` + call("call-2", "waiting.md") + `]`}},
		{`INSERT INTO chat_session (id, context_id, parent_session_id, parent_turn_seq, parent_call_id) VALUES ($1, $3, $4, 1, 'call-1'), ($2, $3, $4, 1, 'call-2')`,
			[]any{doneID, waitingID, contextID, parentID}},
	}
	for _, s := range seed {
		if _, err := db.Pool.ExecContext(ctx, s.query, s.args...); err != nil {
			t.Fatalf("%s: %v", s.query, err)
		}
	}

	step(steps)
	if n := countRows(t, db, `SELECT count(*) FROM chat_session WHERE id = $1 AND status = 'finished' AND name = 'done.md' AND started_at = created_at AND ended_at = active_at AND item_id IS NULL`, doneID); n != 1 {
		t.Error("the answered child is not finished, named, started at its creation, and ended at its last activity")
	}
	if n := countRows(t, db, `SELECT count(*) FROM chat_session WHERE id = $1 AND status = 'paused' AND name = 'waiting.md' AND started_at IS NOT NULL AND ended_at IS NULL`, waitingID); n != 1 {
		t.Error("the waiting child is not paused, named, started, and unended")
	}
	if n := countRows(t, db, `SELECT count(*) FROM chat_session WHERE id = $1 AND status IS NULL AND started_at IS NULL`, parentID); n != 1 {
		t.Error("the person's session took a child's status")
	}
	if _, err := db.Pool.ExecContext(ctx, `UPDATE chat_session SET status = 'lost' WHERE id = $1`, doneID); err == nil {
		t.Error("a status outside running, paused, finished, stopped, and failed was accepted")
	}
	if _, err := db.Pool.ExecContext(ctx, `UPDATE chat_session SET status = 'running', started_at = now() WHERE id = $1`, parentID); err == nil {
		t.Error("a person's session took a status")
	}
	read := readSession(t, c, contextID, parentID)
	if len(read.Children) != 2 || read.Children[0].Status != chat.ChildFinished || read.Children[1].Status != chat.ChildPaused {
		t.Errorf("children = %+v, want the finished child, then the paused one", read.Children)
	}

	step(-steps)
	if n := countRows(t, db, `SELECT count(*) FROM information_schema.columns WHERE table_name = 'chat_session' AND column_name IN ('status', 'name', 'item_id', 'started_at', 'ended_at')`); n != 0 {
		t.Errorf("columns after the down = %d, want none of the child's run", n)
	}
	if n := countRows(t, db, `SELECT count(*) FROM chat_session WHERE parent_session_id = $1`, parentID); n != 2 {
		t.Errorf("children after the down = %d, want both kept", n)
	}
	step(steps)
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

func gatedSubagentEndpoint(t *testing.T, gate *aitest.Gate, main func(last string) aitest.Reply, child []aitest.Reply) *aitest.Endpoint {
	t.Helper()
	var (
		mu     sync.Mutex
		served int
	)
	return aitest.Serve(t, aitest.Routes{
		ChatCompletions: func(ctx context.Context, req aitest.ChatRequest) aitest.Reply {
			if isMainRequest(req) {
				return main(req.Messages[len(req.Messages)-1].Text)
			}
			mu.Lock()
			n := served
			served++
			mu.Unlock()
			if n == 0 {
				_ = gate.Wait(ctx)
			}
			return child[min(n, len(child)-1)]
		},
	})
}

func until(t *testing.T, st stream, done func(sse.Event) bool) []sse.Event {
	t.Helper()
	var out []sse.Event
	for {
		e := st.next(t)
		out = append(out, e)
		if done(e) {
			return out
		}
		if e.Type == chat.EventDone || e.Type == chat.EventError {
			t.Fatalf("events = %v, ended before the one awaited", eventNames(out))
		}
	}
}

func mainTurnCommitted(t *testing.T, call int) func(sse.Event) bool {
	return func(e sse.Event) bool {
		if e.Type != chat.EventTurnCommitted {
			return false
		}
		d := decodeData[chat.TurnCommitted](t, e)
		return d.Agent == "" && d.Call == call
	}
}

func TestChat_AMessageToARunningSubAgentReachesItsNextModelCallAndOneToAFinishedSubAgentIsRedirected(t *testing.T) {
	db := integration.Database(t)
	const (
		relay = "Look at the lighthouse too."
		later = "Add the tides."
	)
	gate := new(aitest.Gate)
	endpoint := gatedSubagentEndpoint(t, gate,
		func(last string) aitest.Reply {
			if strings.Contains(last, "summarize the harbor files") {
				return toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor-files")})
			}
			return textReply(t, "Done.")
		},
		[]aitest.Reply{toolReply(t, modelCall{"sub-1", "nope", `{}`}), textReply(t, boundFindings)},
	)
	s := integration.Start(t, boundOptions(t, db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor-files"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	session := createSession(t, c, source.ID)
	path := messagesOf(source.ID, session.ID)

	c.Post(t, path, chat.SendMessage{Text: "hi", To: uuid.NewV7().String()}).Expect(t, http.StatusNotFound)

	st := openStream(t, t.Context(), s, path, "summarize the harbor files")
	events := until(t, st, func(e sse.Event) bool { return e.Type == chat.EventSubagentStarted })
	childID := decodeData[chat.SubagentStarted](t, events[len(events)-1]).Agent
	gate.Await(t, 1)
	q := queueTo(t, c, path, chat.SendMessage{Text: relay, To: childID})
	gate.Open()
	rest, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	events = append(events, rest...)
	if names := eventNames(events); names[len(names)-1] != chat.EventDone {
		t.Fatalf("events = %v, want done last", names)
	}
	took := slices.IndexFunc(events, func(e sse.Event) bool {
		return e.Type == chat.EventMessageStarted && decodeData[chat.MessageStarted](t, e) == chat.MessageStarted{ID: q.ID, Text: relay, Agent: childID}
	})
	finished := slices.IndexFunc(events, func(e sse.Event) bool { return e.Type == chat.EventSubagentFinished })
	if took < 0 || finished < 0 || took > finished {
		t.Fatalf("events = %v, want the sub-agent's message_started before it finished", eventNames(events))
	}
	child := sentRequests(t, endpoint, false)
	if len(child) != 2 {
		t.Fatalf("sub-agent's model calls = %d, want 2", len(child))
	}
	var text string
	if last := child[1][len(child[1])-1]; last.Role != "user" || json.Unmarshal(last.Content, &text) != nil || text != relay {
		t.Errorf("sub-agent's second call ends with %+v, want the message", last)
	}
	for _, messages := range sentRequests(t, endpoint, true) {
		for _, m := range messages {
			if strings.Contains(string(m.Content), relay) {
				t.Error("the main agent read the sub-agent's message")
			}
		}
	}
	if got := queuedCount(t, db, session.ID); got != 0 {
		t.Errorf("queued after done = %d, want the message dequeued with the sub-agent's turn", got)
	}
	if got := countRows(t, db, `SELECT count(*) FROM chat_turn WHERE session_id = $1 AND items::text LIKE '%' || $2 || '%'`, childID, relay); got != 1 {
		t.Errorf("sub-agent turns holding the message = %d, want 1", got)
	}

	redirected, err := openMessage(t, t.Context(), s, path, chat.SendMessage{Text: later, To: childID}).rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if names := eventNames(redirected); len(names) < 3 || names[0] != chat.EventMessageRedirected || names[1] != chat.EventMessageStarted || names[len(names)-1] != chat.EventDone {
		t.Fatalf("events = %v, want message_redirected, message_started, and done last", names)
	}
	if got := decodeData[chat.MessageRedirected](t, redirected[0]); got != (chat.MessageRedirected{Agent: childID, Status: chat.ChildFinished}) {
		t.Errorf("message_redirected = %+v, want the sub-agent finished", got)
	}
	if got := decodeData[chat.MessageStarted](t, redirected[1]); got.Text != later || got.Agent != "" {
		t.Errorf("message_started = %+v, want the person's text, the main agent's", got)
	}
	main := sentRequests(t, endpoint, true)
	last := main[len(main)-1]
	note := "(service) This message was sent to sub-agent " + childID + ", which is finished:\n\n" + later
	if err := json.Unmarshal(last[len(last)-1].Content, &text); err != nil || text != note {
		t.Errorf("main agent's last message = %s, want the service's note and the text", last[len(last)-1].Content)
	}
}

func TestChat_APlainMessageIsTakenAtOnceWhileTheMainAgentWaitsOnlyOnSubAgentsFromEitherReplica(t *testing.T) {
	db := integration.Database(t)
	gate := new(aitest.Gate)
	endpoint := gatedSubagentEndpoint(t, gate,
		func(last string) aitest.Reply {
			if strings.Contains(last, "summarize the harbor files") {
				return toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor-files")})
			}
			return textReply(t, "Waiting.")
		},
		[]aitest.Reply{textReply(t, boundFindings)},
	)
	s := integration.Start(t, boundOptions(t, db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor-files"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	session := createSession(t, c, source.ID)
	path := messagesOf(source.ID, session.ID)

	st := openStream(t, t.Context(), s, path, "summarize the harbor files")
	until(t, st, mainTurnCommitted(t, 2))
	q := queueMessageTo(t, c, path, "and the meadow?")
	events := until(t, st, mainTurnCommitted(t, 3))
	if got := startedIDs(t, events); !slices.Equal(got, []string{q.ID}) {
		t.Fatalf("events = %v, want the message taken while the sub-agent runs", eventNames(events))
	}

	queueMessage(t, db, session.ID, "and the river?")
	events = until(t, st, mainTurnCommitted(t, 4))
	var started []chat.MessageStarted
	for _, e := range events {
		if e.Type == chat.EventMessageStarted {
			started = append(started, decodeData[chat.MessageStarted](t, e))
		}
	}
	if len(started) != 1 || started[0].Text != "and the river?" {
		t.Fatalf("events = %v, want the message another replica queued taken while the sub-agent runs", eventNames(events))
	}
	gate.Open()
	rest, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if names := eventNames(rest); !slices.Contains(names, chat.EventSubagentFinished) || names[len(names)-1] != chat.EventDone {
		t.Fatalf("events = %v, want the sub-agent finished after the messages, and done last", names)
	}
}

func TestChat_TheQueuedMessageChildMigrationGoesDownAndUp(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	ms := data.Migrations().Migrations
	at := slices.IndexFunc(ms, func(m migrate.Migration) bool { return m.Name == "chat_queued_message_child" })
	if at < 0 {
		t.Fatal("the migrations hold no chat_queued_message_child")
	}
	steps := len(ms) - at
	step := func(n int) {
		t.Helper()
		c.Post(t, "/admin/database/schema/steps", fmt.Sprintf(`{"set":"app","steps":%d}`, n)).Expect(t, http.StatusOK)
	}
	column := `SELECT count(*) FROM information_schema.columns WHERE table_name = 'chat_queued_message' AND column_name = 'child_session_id'`
	if n := countRows(t, db, column); n != 1 {
		t.Fatalf("child_session_id columns = %d, want 1", n)
	}
	session := createSession(t, c, createContext(t, c, explicit(contexts.Root, "desk")).ID)
	if _, err := db.Pool.ExecContext(t.Context(), `INSERT INTO chat_queued_message (id, session_id, text, child_session_id) VALUES ($1, $2, 'x', $2)`, uuid.NewV7().String(), session.ID); err == nil {
		t.Error("a message sent to its own session as a child was accepted")
	}
	step(-steps)
	if n := countRows(t, db, column); n != 0 {
		t.Errorf("child_session_id columns after the down = %d, want none", n)
	}
	step(steps)
	if n := countRows(t, db, column); n != 1 {
		t.Errorf("child_session_id columns after the up = %d, want 1", n)
	}
}

func outputOf(t *testing.T, events []sse.Event, callID string) string {
	t.Helper()
	for _, e := range events {
		if e.Type != chat.EventToolResult {
			continue
		}
		if r := decodeData[chat.ToolResult](t, e); r.CallID == callID && r.Agent == "" {
			return r.Output
		}
	}
	t.Fatalf("events = %v, want %s's tool_result", eventNames(events), callID)
	return ""
}

func subagentIDIn(t *testing.T, output string) string {
	t.Helper()
	var out struct {
		SubagentID string `json:"subagent_id"`
	}
	if err := json.Unmarshal([]byte(output), &out); err != nil || out.SubagentID == "" {
		t.Errorf("output %s names no sub-agent: %v", output, err)
	}
	return out.SubagentID
}

func relayArguments(id, text string) string {
	return `{"subagent_id":"` + id + `","text":"` + text + `"}`
}

func TestChat_ARelayReachesARunningSubAgentAndResumesAFinishedOneWhoseNewAnalysisContinuesTheFirst(t *testing.T) {
	db := integration.Database(t)
	const (
		relay = "Look at the lighthouse too."
		tides = "Add the tides."
	)
	var (
		mu      sync.Mutex
		childID string
		parked  = make(chan struct{})
		release = sync.OnceFunc(func() { close(parked) })
	)
	t.Cleanup(release)
	gate := new(aitest.Gate)
	endpoint := gatedSubagentEndpoint(t, gate,
		func(last string) aitest.Reply {
			if strings.Contains(last, `"status":"running"`) {
				<-parked
			}
			mu.Lock()
			defer mu.Unlock()
			switch {
			case strings.Contains(last, "summarize the harbor files"):
				return toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor-files")})
			case strings.Contains(last, "add the tides"):
				return toolReply(t, modelCall{"call-3", "relay_to_subagent", relayArguments(childID, tides)})
			case strings.Contains(last, `"queued":true`):
				return textReply(t, "Waiting.")
			case strings.Contains(last, `"status":"running"`) && childID == "":
				childID = subagentIDIn(t, last)
				return toolReply(t, modelCall{"call-2", "relay_to_subagent", relayArguments(childID, relay)})
			}
			return textReply(t, "Done.")
		},
		[]aitest.Reply{toolReply(t, modelCall{"sub-1", "nope", `{}`}), textReply(t, boundFindings), textReply(t, "The tides are high.")},
	)
	s := integration.Start(t, boundOptions(t, db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor-files"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	session := createSession(t, c, source.ID)
	path := messagesOf(source.ID, session.ID)
	published := integration.Subscribe(t, items.ItemCreated.Type())

	st := openStream(t, t.Context(), s, path, "summarize the harbor files")
	gate.Await(t, 1)
	release()
	events := until(t, st, mainTurnCommitted(t, 2))
	gate.Open()
	rest, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	events = append(events, rest...)
	if names := eventNames(events); names[len(names)-1] != chat.EventDone {
		t.Fatalf("events = %v, want done last", names)
	}
	if got := outputOf(t, events, "call-2"); got != `{"subagent_id":"`+childID+`","status":"running","queued":true}` {
		t.Errorf("relay output = %s, want the message queued for the running sub-agent", got)
	}
	took := slices.IndexFunc(events, func(e sse.Event) bool {
		if e.Type != chat.EventMessageStarted {
			return false
		}
		d := decodeData[chat.MessageStarted](t, e)
		return d.Text == relay && d.Agent == childID
	})
	if took < 0 {
		t.Errorf("events = %v, want the sub-agent's message_started for the relayed message", eventNames(events))
	}
	first := finishedOf(t, events)
	if len(first) != 1 || first[0].Status != chat.ChildFinished || first[0].ItemID == "" {
		t.Fatalf("subagent_finished = %+v, want the child finished with its analysis", first)
	}
	child := sentRequests(t, endpoint, false)
	var text string
	if len(child) != 2 || json.Unmarshal(child[1][len(child[1])-1].Content, &text) != nil || text != relay {
		t.Fatalf("sub-agent's model calls = %d, want the second to end with the relayed message", len(child))
	}
	before := webtest.Decode[chat.Transcript](t, c.Get(t, sessionsOf(source.ID)+"/"+session.ID), http.StatusOK).Children

	resumed, err := openStream(t, t.Context(), s, path, "add the tides").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if names := eventNames(resumed); names[len(names)-1] != chat.EventDone {
		t.Fatalf("events = %v, want done last", names)
	}
	if got := startedOf(t, resumed); len(got) != 1 || got[0] != (chat.SubagentStarted{Agent: childID, CallID: "call-3", Target: target.ID, Name: "harbor.md"}) {
		t.Errorf("subagent_started = %+v, want the child started again by the relay", got)
	}
	var out map[string]string
	if err := json.Unmarshal([]byte(outputOf(t, resumed, "call-3")), &out); err != nil ||
		!reflect.DeepEqual(out, map[string]string{"subagent_id": childID, "target": target.ID, "name": "harbor.md", "status": "running"}) {
		t.Errorf("relay output = %v, want the shape of a start", out)
	}
	second := finishedOf(t, resumed)
	if len(second) != 1 || second[0].Status != chat.ChildFinished || second[0].ItemID == "" || second[0].ItemID == first[0].ItemID {
		t.Fatalf("subagent_finished = %+v, want the child finished with a new analysis", second)
	}
	child = sentRequests(t, endpoint, false)
	last := child[len(child)-1]
	if len(child) != 3 || len(last) < 6 || json.Unmarshal(last[len(last)-1].Content, &text) != nil || text != tides {
		t.Errorf("resumed sub-agent's call = %+v, want its stored turns, then the relayed message", last)
	}

	after := webtest.Decode[chat.Transcript](t, c.Get(t, sessionsOf(source.ID)+"/"+session.ID), http.StatusOK).Children
	if len(before) != 1 || len(after) != 1 {
		t.Fatalf("children = %+v, then %+v, want the one child", before, after)
	}
	ch := after[0]
	if ch.ID != childID || ch.CallID != "call-1" || ch.Status != chat.ChildFinished || ch.ItemID == nil || *ch.ItemID != second[0].ItemID ||
		ch.EndedAt == nil || before[0].EndedAt == nil || ch.StartedAt.Before(*before[0].EndedAt) {
		t.Errorf("child = %+v, after %+v, want its first call, finished, holding the new analysis, its latest run started after the first ended", ch, before[0])
	}

	firstItem := webtest.Decode[items.Item](t, c.Get(t, "/api/items/"+first[0].ItemID), http.StatusOK)
	if o := firstItem.Origin; o == nil || o.SubagentSessionID != childID || o.Continues != "" {
		t.Errorf("first origin = %+v, want the sub-agent and no analysis it continues", o)
	}
	item := webtest.Decode[items.Item](t, c.Get(t, "/api/items/"+second[0].ItemID), http.StatusOK)
	o := item.Origin
	if item.Name != "harbor.md" || o == nil || o.TargetContextID != target.ID || o.SessionID != session.ID || o.Instruction == nil || *o.Instruction != tides ||
		o.SubagentSessionID != childID || o.Continues != first[0].ItemID || o.Approval != nil {
		t.Errorf("read = %+v with origin %+v, want the relayed message as its instruction, the sub-agent, and the analysis it continues", item, o)
	}
	if got := countRows(t, db, `SELECT count(*) FROM context_item WHERE context_id = $1`, target.ID); got != 2 {
		t.Errorf("references in the target = %d, want both analyses placed there", got)
	}

	e := published.AwaitType(t, items.ItemCreated.Type(), second[0].ItemID)
	var data items.ItemData
	if err := json.Unmarshal(e.Data, &data); err != nil {
		t.Fatalf("item.created data %s: %v", e.Data, err)
	}
	if data.Origin == nil || data.Origin.SubagentSessionID != childID || data.Origin.Continues != first[0].ItemID {
		t.Errorf("item.created = %s, want the sub-agent and the analysis it continues", e.Data)
	}
}

func TestChat_StopCancelsARunningSubAgentWhichSavesNothingAndCannotBeStoppedAgain(t *testing.T) {
	db := integration.Database(t)
	var (
		mu      sync.Mutex
		childID string
	)
	gate := new(aitest.Gate)
	endpoint := gatedSubagentEndpoint(t, gate,
		func(last string) aitest.Reply {
			mu.Lock()
			defer mu.Unlock()
			switch {
			case strings.Contains(last, "summarize the harbor files"):
				return toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor-files")})
			case strings.Contains(last, "stop it again"):
				return toolReply(t, modelCall{"call-3", "stop_subagent", `{"subagent_id":"` + childID + `"}`})
			case strings.Contains(last, `"status":"running"`) && childID == "":
				childID = subagentIDIn(t, last)
				return toolReply(t, modelCall{"call-2", "stop_subagent", `{"subagent_id":"` + childID + `"}`})
			}
			return textReply(t, "Done.")
		},
		[]aitest.Reply{textReply(t, boundFindings)},
	)
	s := integration.Start(t, boundOptions(t, db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor-files"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	session := createSession(t, c, source.ID)
	path := messagesOf(source.ID, session.ID)

	events, err := openStream(t, t.Context(), s, path, "summarize the harbor files").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if names := eventNames(events); names[len(names)-1] != chat.EventDone {
		t.Fatalf("events = %v, want done last", names)
	}
	if got := outputOf(t, events, "call-2"); got != `{"subagent_id":"`+childID+`","status":"stopped"}` {
		t.Errorf("stop output = %s, want the child stopped", got)
	}
	if got := finishedOf(t, events); len(got) != 1 || got[0] != (chat.SubagentFinished{Agent: childID, Status: chat.ChildStopped}) {
		t.Errorf("subagent_finished = %+v, want the child stopped, with no item", got)
	}
	if got := deliveredResults(t, endpoint); len(got) != 1 || got[0].Status != "stopped" || got[0].ItemID != "" {
		t.Errorf("results = %+v, want the child's stopped result", got)
	}
	children := webtest.Decode[chat.Transcript](t, c.Get(t, sessionsOf(source.ID)+"/"+session.ID), http.StatusOK).Children
	if len(children) != 1 || children[0].Status != chat.ChildStopped || children[0].ItemID != nil || children[0].EndedAt == nil {
		t.Errorf("children = %+v, want the child stopped, with no analysis", children)
	}
	if got := countRows(t, db, `SELECT count(*) FROM context_item WHERE context_id = $1`, target.ID); got != 0 {
		t.Errorf("references in the target = %d, want none", got)
	}

	again, err := openStream(t, t.Context(), s, path, "stop it again").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if got := outputOf(t, again, "call-3"); !strings.Contains(got, childID) || !strings.Contains(got, "stopped, not running") {
		t.Errorf("stop output = %s, want an error naming the child and its status", got)
	}
	if names := eventNames(again); names[len(names)-1] != chat.EventDone {
		t.Errorf("events = %v, want done last", names)
	}
}

func TestChat_TheAnalysisSubagentMigrationFillsStoredSubAgentsAndGoesDownAndUp(t *testing.T) {
	db := integration.Database(t)
	endpoint := subagentEndpoint(t,
		[]mainTurn{{"summarize the harbor files", toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor-files")})}},
		map[string][]aitest.Reply{harborTask: {textReply(t, boundFindings)}},
	)
	c := integration.Start(t, boundOptions(t, db, endpoint)).Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor-files"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	session := createSession(t, c, source.ID)
	c.Post(t, messagesOf(source.ID, session.ID), chat.SendMessage{Text: "summarize the harbor files"}).Expect(t, http.StatusOK)
	childID, _ := childOf(t, db, session.ID)

	ms := data.Migrations().Migrations
	at := slices.IndexFunc(ms, func(m migrate.Migration) bool { return m.Name == "analysis_subagent" })
	if at < 0 {
		t.Fatal("the migrations hold no analysis_subagent")
	}
	steps := len(ms) - at
	step := func(n int) {
		t.Helper()
		c.Post(t, "/admin/database/schema/steps", fmt.Sprintf(`{"set":"app","steps":%d}`, n)).Expect(t, http.StatusOK)
	}
	columns := `SELECT count(*) FROM information_schema.columns WHERE table_name = 'analysis' AND column_name IN ('subagent_session_id', 'continues')`
	stored := `SELECT count(*) FROM analysis WHERE subagent_session_id = $1 AND continues IS NULL`
	if n := countRows(t, db, stored, childID); n != 1 {
		t.Fatalf("analyses naming the sub-agent = %d, want 1", n)
	}
	if _, err := db.Pool.ExecContext(t.Context(), `UPDATE analysis SET subagent_session_id = NULL, continues = $1 WHERE subagent_session_id = $2`, uuid.NewV7().String(), childID); err == nil {
		t.Error("an analysis that continues another without naming its sub-agent was accepted")
	}
	step(-steps)
	if n := countRows(t, db, columns); n != 0 {
		t.Errorf("columns after the down = %d, want none", n)
	}
	step(steps)
	if n := countRows(t, db, columns); n != 2 {
		t.Fatalf("columns after the up = %d, want both", n)
	}
	if n := countRows(t, db, stored, childID); n != 1 {
		t.Errorf("analyses naming the sub-agent after the up = %d, want the stored analysis filled from its child", n)
	}
}

func TestChat_TheChildHoldMigrationGoesDownAndUp(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	ms := data.Migrations().Migrations
	at := slices.IndexFunc(ms, func(m migrate.Migration) bool { return m.Name == "chat_session_child_hold" })
	if at < 0 {
		t.Fatal("the migrations hold no chat_session_child_hold")
	}
	steps := len(ms) - at
	step := func(n int) {
		t.Helper()
		c.Post(t, "/admin/database/schema/steps", fmt.Sprintf(`{"set":"app","steps":%d}`, n)).Expect(t, http.StatusOK)
	}
	held := `SELECT (SELECT count(*) FROM information_schema.columns WHERE table_name = 'chat_session' AND column_name IN ('instruction', 'decision_id')) +
		(SELECT count(*) FROM information_schema.tables WHERE table_name = 'chat_child_result')`
	if n := countRows(t, db, held); n != 3 {
		t.Fatalf("instruction and decision columns and result table = %d, want 3", n)
	}
	session := createSession(t, c, createContext(t, c, explicit(contexts.Root, "desk")).ID)
	if _, err := db.Pool.ExecContext(t.Context(), `UPDATE chat_session SET instruction = 'x' WHERE id = $1`, session.ID); err == nil {
		t.Error("a session a person created was given an instruction")
	}
	if _, err := db.Pool.ExecContext(t.Context(), `UPDATE chat_session SET decision_id = $1 WHERE id = $2`, uuid.NewV7().String(), session.ID); err == nil {
		t.Error("a session that is no paused child was given a decision")
	}
	step(-steps)
	if n := countRows(t, db, held); n != 0 {
		t.Errorf("instruction and decision columns and result table after the down = %d, want none", n)
	}
	step(steps)
	if n := countRows(t, db, held); n != 3 {
		t.Errorf("instruction and decision columns and result table after the up = %d, want 3", n)
	}
}

func oneSlotEndpoint(t *testing.T, db *pgtest.Database, meadowAsk aitest.Reply) *aitest.Endpoint {
	t.Helper()
	const meadowTask = "Summarize the meadow."
	meadowArguments := `{"target":"/harbor","instruction":"` + meadowTask + `","name":"meadow.md"}`
	pausedChildren := func(ctx context.Context) {
		deadline := time.Now().Add(10 * time.Second)
		for time.Now().Before(deadline) && ctx.Err() == nil {
			if countRows(t, db, `SELECT count(*) FROM chat_session WHERE status = 'paused'`) == 1 {
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
	var (
		mu     sync.Mutex
		served = map[string]int{}
	)
	children := map[string][]aitest.Reply{
		harborTask: {toolReply(t, modelCall{"sub-1", "list", `{}`}), textReply(t, boundFindings)},
		meadowTask: {meadowAsk, textReply(t, boundFindings)},
	}
	return aitest.Serve(t, aitest.Routes{
		ChatCompletions: func(ctx context.Context, req aitest.ChatRequest) aitest.Reply {
			if !isMainRequest(req) {
				key := req.Messages[1].Text
				mu.Lock()
				n := served[key]
				served[key]++
				mu.Unlock()
				return children[key][min(n, len(children[key])-1)]
			}
			last := req.Messages[len(req.Messages)-1].Text
			switch {
			case strings.Contains(last, `"status":"finished"`):
				return textReply(t, "Done.")
			case strings.Contains(last, `"name":"harbor.md"`):
				pausedChildren(ctx)
				return toolReply(t, modelCall{"call-2", "start_subagent", meadowArguments})
			case strings.Contains(last, `"name":"meadow.md"`):
				return toolReply(t, modelCall{"m1", "list", `{}`})
			case strings.Contains(last, "not now"):
				return toolReply(t, modelCall{"m2", "list", `{}`})
			case strings.Contains(last, "go"):
				return toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor")})
			}
			return textReply(t, "Done.")
		},
	})
}

func TestChat_DecisionsBeyondTheFreeSlotsLeaveASubAgentWaitingDecidedUntilTheNextAnswer(t *testing.T) {
	db := integration.Database(t)
	endpoint := oneSlotEndpoint(t, db, toolReply(t, modelCall{"sub-2", "list", `{}`}))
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

	events, err := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "go").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	pending := required(t, events)
	var callIDs []string
	for _, p := range pending {
		callIDs = append(callIDs, p.CallID)
	}
	if !reflect.DeepEqual(callIDs, []string{"m1", "call-1/sub-1", "call-2/sub-2"}) {
		t.Fatalf("interactions = %v, want the main agent's list, then both paused sub-agents' with one slot between them", callIDs)
	}
	var harbor, meadow string
	err = db.Pool.QueryRowContext(t.Context(),
		`SELECT min(id::text) FILTER (WHERE name = 'harbor.md'), min(id::text) FILTER (WHERE name = 'meadow.md') FROM chat_session WHERE parent_session_id = $1`, session.ID,
	).Scan(&harbor, &meadow)
	if err != nil {
		t.Fatalf("read the children: %v", err)
	}

	resumed := decide(t, s, decisionsOf(source.ID, session.ID),
		chat.Decision{CallID: "m1", Decision: chat.DecisionDeny, Note: "not now"},
		chat.Decision{CallID: "call-1/sub-1", Decision: chat.DecisionApprove},
		chat.Decision{CallID: "call-2/sub-2", Decision: chat.DecisionApprove},
	)
	if got := required(t, resumed); len(got) != 1 || got[0].CallID != "m2" {
		t.Fatalf("interactions = %+v, want the main agent's new list alone, the waiting sub-agent not asked again", got)
	}
	if got := startedOf(t, resumed); len(got) != 1 || got[0].Agent != harbor {
		t.Errorf("subagent_started = %+v, want the harbor alone, the oldest, in the one slot", got)
	}
	if got := finishedOf(t, resumed); len(got) != 1 || got[0].Agent != harbor || got[0].Status != chat.ChildFinished {
		t.Errorf("subagent_finished = %+v, want the harbor finished and no sub-agent failed", got)
	}
	read := readSession(t, c, source.ID, session.ID)
	if len(read.Pending) != 2 || read.Pending[0].CallID != "m2" || read.Pending[0].Decision != "" ||
		read.Pending[1].CallID != "call-2/sub-2" || read.Pending[1].Decision != chat.DecisionApprove {
		t.Errorf("pending = %+v, want the new list, then the meadow's decided list waiting for a slot", read.Pending)
	}
	statuses := map[string]chat.ChildStatus{}
	for _, child := range read.Children {
		statuses[child.ID] = child.Status
	}
	if statuses[harbor] != chat.ChildFinished || statuses[meadow] != chat.ChildPaused {
		t.Errorf("children = %+v, want the harbor finished and the meadow paused", read.Children)
	}
	if n := countRows(t, db, `SELECT count(*) FROM chat_session WHERE id = $1 AND decision_id IS NOT NULL`, meadow); n != 1 {
		t.Errorf("the meadow's recorded decision = %d rows, want it waiting decided", n)
	}

	last := decide(t, s, decisionsOf(source.ID, session.ID), chat.Decision{CallID: "m2", Decision: chat.DecisionDeny, Note: "stop asking"})
	if end := last[len(last)-1]; end.Type != chat.EventDone {
		t.Fatalf("events = %v, want the answer done", eventNames(last))
	}
	if got := startedOf(t, last); len(got) != 1 || got[0] != (chat.SubagentStarted{Agent: meadow, CallID: "call-2", Target: target.ID, Name: "meadow.md"}) {
		t.Errorf("subagent_started = %+v, want the waiting meadow resumed under its start call", got)
	}
	if got := finishedOf(t, last); len(got) != 1 || got[0].Agent != meadow || got[0].Status != chat.ChildFinished || got[0].ItemID == "" {
		t.Errorf("subagent_finished = %+v, want the meadow finished with its analysis", got)
	}
	read = readSession(t, c, source.ID, session.ID)
	if len(read.Pending) != 0 {
		t.Errorf("pending = %+v, want none", read.Pending)
	}
	if n := countRows(t, db, `SELECT count(*) FROM chat_session WHERE parent_session_id = $1 AND status = 'finished' AND decision_id IS NULL`, session.ID); n != 2 {
		t.Errorf("finished children with no decision left = %d, want both", n)
	}
	if child := sentRequests(t, endpoint, false); len(child) != 4 {
		t.Errorf("sub-agents' model calls = %d, want each sub-agent's ask, then each resumed answer", len(child))
	}
}

func TestChat_TheSessionReadGivesADeliveredResultAsASubAgentResultInTheTurnThatTookIt(t *testing.T) {
	db := integration.Database(t)
	gate := new(aitest.Gate)
	start := toolReply(t, modelCall{"call-1", "start_subagent", boundArguments("/harbor-files")})
	waiting, answered, findings := textReply(t, "Waiting."), textReply(t, "It finished."), textReply(t, boundFindings)
	endpoint := aitest.Serve(t, aitest.Routes{
		ChatCompletions: func(ctx context.Context, req aitest.ChatRequest) aitest.Reply {
			if !isMainRequest(req) {
				_ = gate.Wait(ctx)
				return findings
			}
			last := req.Messages[len(req.Messages)-1]
			switch {
			case strings.Contains(last.Text, "summarize the harbor files"):
				return start
			case last.Role == "user" && strings.Contains(last.Text, `"subagent_id"`):
				return answered
			}
			return waiting
		},
	})
	s := integration.Start(t, boundOptions(t, db, endpoint))
	c := s.Client()
	source := createContext(t, c, explicit(contexts.Root, "desk"))
	target := createContext(t, c, explicit(contexts.Root, "harbor-files"))
	addRule(t, c, source.ID, `{"tool":"start_subagent","argument":"target","values":["`+target.ID+`"],"effect":"allow"}`)
	session := createSession(t, c, source.ID)

	st := openStream(t, t.Context(), s, messagesOf(source.ID, session.ID), "summarize the harbor files")
	until(t, st, mainTurnCommitted(t, 2))
	gate.Open()
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	if last := events[len(events)-1]; last.Type != chat.EventDone {
		t.Fatalf("events = %v, want done", eventNames(events))
	}

	read := readSession(t, c, source.ID, session.ID)
	if len(read.Children) != 1 || read.Children[0].ItemID == nil {
		t.Fatalf("children = %+v, want the one finished sub-agent", read.Children)
	}
	child := read.Children[0]
	if len(read.Turns) != 3 {
		t.Fatalf("turns = %+v, want the start, the wait, and the turn that took the result", read.Turns)
	}
	for _, turn := range read.Turns[:2] {
		for _, item := range turn.Items {
			if _, ok := item.(chat.SubagentResult); ok {
				t.Errorf("turn %d holds a result, want it only in the turn that took it", turn.Seq)
			}
		}
	}
	took := read.Turns[2].Items
	r, ok := took[0].(chat.SubagentResult)
	if !ok || r.SubagentID != child.ID || r.Target != target.ID || r.Name != "harbor.md" || r.Status != chat.ChildFinished ||
		r.ItemID != *child.ItemID || r.Content != boundFindings || r.Error != "" {
		t.Errorf("the third turn's first item = %#v, want the harbor's finished result", took[0])
	}
	answer, ok := took[len(took)-1].(protocol.Message)
	if len(took) != 2 || !ok || answer.Role != protocol.RoleAssistant || !reflect.DeepEqual(answer.Content, []protocol.ContentPart{protocol.OutputText{Text: "It finished."}}) {
		t.Errorf("the third turn = %#v, want the result, then the answer", took)
	}

	var stored string
	if err := db.Pool.QueryRowContext(t.Context(), `SELECT items->0->'content'->0->>'text' FROM chat_turn WHERE session_id = $1 AND seq = 3`, session.ID).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if got := deliveredResults(t, endpoint); len(got) != 1 || !strings.Contains(stored, `"subagent_id":"`+child.ID+`"`) {
		t.Errorf("stored = %q, delivered %+v, want the stored turn to keep the user message the model received", stored, got)
	}
}
