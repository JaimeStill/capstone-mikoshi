package chat_test

import (
	"context"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
	"uuid"

	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/internal/outboxtest"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const (
	targetID = "0190a5d1-7a2b-7c3d-8e4f-0000000000c9"
	childID  = "0190a5d1-7a2b-7c3d-8e4f-0000000000a9"
	childB   = "0190a5d1-7a2b-7c3d-8e4f-0000000000aa"
)

const (
	harborTask = "Summarize the harbor."
	meadowTask = "Summarize the meadow."
)

const findings = "The harbor lies north [h1]."

func boundCall(target string) string {
	return subagentCall(target, harborTask, "harbor.md")
}

func subagentCall(target, instruction, name string) string {
	return `{"target":"` + target + `","instruction":"` + instruction + `","name":"` + name + `"}`
}

func contextOf(id, parent, name, kind string) sqltest.Response {
	var parentID driver.Value
	if parent != "" {
		parentID = parent
	}
	return sqltest.Response{
		Columns: []string{"id", "parent_id", "name", "kind", "filter", "created_at"},
		Rows:    [][]driver.Value{{id, parentID, name, kind, nil, stamp}},
	}
}

func target() sqltest.Response {
	return contextOf(targetID, contexts.Root, "harbor", "explicit")
}

func childRow(id string) sqltest.Response {
	return sqltest.Response{Columns: sessionColumns, Rows: [][]driver.Value{{id, targetID, nil, false, stamp, stamp}}}
}

func childPending(parentCall, call string, p chat.Interaction) sqltest.Response {
	return sqltest.Response{
		Columns: []string{"id", "call_id", "name", "arguments", "session_id", "context_id", "parent_call_id"},
		Rows:    [][]driver.Value{{p.ID, call, p.Name, p.Arguments, childID, targetID, parentCall}},
	}
}

type held struct {
	id       string
	status   chat.ChildStatus
	decision string
	resultID string
	result   string
}

func heldRows(rows ...held) sqltest.Response {
	r := sqltest.Response{Columns: []string{"id", "target", "name", "status", "decision_id", "result_id", "result"}}
	for _, h := range rows {
		var decision, resultID, result driver.Value
		if h.decision != "" {
			decision = h.decision
		}
		if h.result != "" {
			resultID, result = h.resultID, h.result
		}
		r.Rows = append(r.Rows, []driver.Value{h.id, targetID, "harbor.md", string(h.status), decision, resultID, result})
	}
	return r
}

func allowBound() sqltest.Response {
	return pathRows(
		stepRule{Context: contextID, ID: ruleA, Tool: "start_subagent", Argument: "target", Values: `["` + targetID + `"]`, Effect: agent.Allow},
		stepRule{Context: contexts.Root, Depth: 1},
	)
}

func childList(children ...chat.Child) sqltest.Response {
	r := sqltest.Response{Columns: []string{"id", "call_id", "turn", "target", "name", "status", "item_id", "started_at", "ended_at"}}
	for _, c := range children {
		var name, item, ended driver.Value
		if c.Name != nil {
			name = *c.Name
		}
		if c.ItemID != nil {
			item = *c.ItemID
		}
		if c.EndedAt != nil {
			ended = *c.EndedAt
		}
		r.Rows = append(r.Rows, []driver.Value{c.ID, c.CallID, int64(c.Turn), c.Target, name, string(c.Status), item, c.StartedAt, ended})
	}
	return r
}

var (
	finishedChild = chat.Child{ID: childID, CallID: "c1", Turn: 1, Target: targetID, Name: new("harbor.md"), Status: chat.ChildFinished, ItemID: new(itemID), StartedAt: stamp, EndedAt: new(stamp)}
	runningChild  = chat.Child{ID: childB, CallID: "c2", Turn: 1, Target: targetID, Name: new("meadow.md"), Status: chat.ChildRunning, StartedAt: stamp}
)

func callTurn(seq int) sqltest.Response {
	return sqltest.Response{Columns: []string{"seq"}, Rows: [][]driver.Value{{int64(seq)}}}
}

func childStarted(id string) []sqltest.Response {
	return []sqltest.Response{callTurn(1), childRow(id)}
}

func pausedRun() []sqltest.Response { return []sqltest.Response{affected(1), eventWritten()} }

func childCommitted(id string, pending bool) []sqltest.Response {
	out := []sqltest.Response{affected(1), childRow(id), affected(1)}
	if pending {
		out = append(out, affected(1))
	}
	return out
}

func analysisSaved(name string) []sqltest.Response {
	return []sqltest.Response{target(), availableBlob(), analysisRow(name, len(findings)), affected(1), eventWritten(), affected(1), eventWritten()}
}

func childEnded() []sqltest.Response {
	return []sqltest.Response{affected(1), affected(1)}
}

func delivering(took ...chat.QueuedMessage) []sqltest.Response {
	out := committed(took...)
	at := 1
	if len(took) > 0 {
		at = 2
	}
	return slices.Insert(out, at, affected(1))
}

type agents struct {
	mu       sync.Mutex
	main     []aitest.Reply
	children map[string][]aitest.Reply
	gates    map[string]chan struct{}
	arrived  map[string]chan struct{}
	after    map[int]string
	openAt   map[int]string
	served   map[string]int
	seen     []aitest.ChatRequest
}

func newAgents(main []aitest.Reply, children map[string][]aitest.Reply) *agents {
	return &agents{main: main, children: children, gates: map[string]chan struct{}{}, arrived: map[string]chan struct{}{}, after: map[int]string{}, openAt: map[int]string{}, served: map[string]int{}}
}

func (g *agents) arrival(key string) chan struct{} {
	c, ok := g.arrived[key]
	if !ok {
		c = make(chan struct{})
		g.arrived[key] = c
	}
	return c
}

func (g *agents) policy(t *testing.T, maxCalls int) chat.Options {
	t.Helper()
	return endpointPolicy(t, maxCalls, aitest.Serve(t, aitest.Routes{ChatCompletions: g.route}))
}

func isMain(req aitest.ChatRequest) bool {
	return len(req.Messages) > 0 && strings.Contains(req.Messages[0].Text, "start_subagent")
}

func (g *agents) gate(key string) chan struct{} {
	c, ok := g.gates[key]
	if !ok {
		c = make(chan struct{})
		g.gates[key] = c
	}
	return c
}

func (g *agents) route(ctx context.Context, req aitest.ChatRequest) aitest.Reply {
	g.mu.Lock()
	g.seen = append(g.seen, req)
	if isMain(req) {
		n := g.served[""]
		g.served[""]++
		if key, ok := g.openAt[n+1]; ok {
			close(g.gate(key))
		}
		var arrived chan struct{}
		if key, ok := g.after[n+1]; ok {
			arrived = g.arrival(key)
		}
		g.mu.Unlock()
		if arrived != nil {
			select {
			case <-arrived:
			case <-ctx.Done():
			}
		}
		return g.main[n]
	}
	key := req.Messages[1].Text
	n := g.served[key]
	g.served[key]++
	gate := g.gate(key)
	if arrived := g.arrival(key); n == 0 {
		close(arrived)
	}
	g.mu.Unlock()
	select {
	case <-gate:
	case <-ctx.Done():
	}
	return g.children[key][n]
}

func (g *agents) arrive(key string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	close(g.arrival(key))
}

func (g *agents) open(instruction string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	close(g.gate(instruction))
}

func (g *agents) requests(main bool) []aitest.ChatRequest {
	g.mu.Lock()
	defer g.mu.Unlock()
	var out []aitest.ChatRequest
	for _, r := range g.seen {
		if isMain(r) == main {
			out = append(out, r)
		}
	}
	return out
}

func (g *agents) openAfter(calls map[int]string) func(chat.Event) {
	return func(e chat.Event) {
		if c, ok := e.Data.(chat.TurnCommitted); ok && c.Agent == "" {
			if instruction, ok := calls[c.Call]; ok {
				g.open(instruction)
			}
		}
	}
}

func (g *agents) started(calls map[string]string) func(chat.Event) {
	return func(e chat.Event) {
		r, ok := e.Data.(chat.ToolResult)
		if !ok || r.Agent != "" {
			return
		}
		if instruction, ok := calls[r.CallID]; ok {
			g.mu.Lock()
			arrived := g.arrival(instruction)
			g.mu.Unlock()
			<-arrived
		}
	}
}

func drained(rec *sqltest.Recorder, call string, left int) func(chat.Event) {
	return func(e chat.Event) {
		if r, ok := e.Data.(chat.ToolResult); ok && r.Agent == "" && r.CallID == call {
			for rec.Pending() > left {
				time.Sleep(time.Millisecond)
			}
		}
	}
}

func every(on ...func(chat.Event)) func(chat.Event) {
	return func(e chat.Event) {
		for _, f := range on {
			f(e)
		}
	}
}

func answerWith(ctx context.Context, a *chat.Answer, on func(chat.Event)) ([]chat.Event, error) {
	var events []chat.Event
	err := a.Run(ctx, func(e chat.Event) {
		events = append(events, e)
		on(e)
	})
	return events, err
}

func toolNames(t *testing.T, req aitest.ChatRequest) []string {
	t.Helper()
	var body struct {
		Tools []struct {
			Function struct {
				Name string `json:"name"`
			} `json:"function"`
		} `json:"tools"`
	}
	if err := json.Unmarshal(req.Body, &body); err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, tool := range body.Tools {
		out = append(out, tool.Function.Name)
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

func results(req aitest.ChatRequest) []subagentResult {
	var out []subagentResult
	for _, m := range req.Messages {
		var r subagentResult
		if m.Role == "user" && json.Unmarshal([]byte(m.Text), &r) == nil && r.SubagentID != "" {
			out = append(out, r)
		}
	}
	return out
}

func agentOf(e chat.Event) string {
	switch d := e.Data.(type) {
	case chat.TextDelta:
		return d.Agent
	case chat.ToolCall:
		return d.Agent
	case chat.ToolResult:
		return d.Agent
	case chat.TurnCommitted:
		return d.Agent
	case chat.SubagentStarted:
		return d.Agent
	case chat.SubagentFinished:
		return d.Agent
	case chat.SubagentPaused:
		return d.Agent
	case chat.MessageStarted:
		return d.Agent
	}
	return ""
}

func agentEvents(events []chat.Event, agent string) []string {
	var out []string
	for _, e := range events {
		if agentOf(e) == agent {
			out = append(out, e.Name)
		}
	}
	return out
}

type startOutput struct {
	SubagentID string `json:"subagent_id"`
	Target     string `json:"target"`
	Name       string `json:"name"`
	Status     string `json:"status"`
	Error      string `json:"error"`
}

func startOutputs(t *testing.T, events []chat.Event) map[string]startOutput {
	t.Helper()
	out := map[string]startOutput{}
	for _, e := range events {
		if r, ok := e.Data.(chat.ToolResult); ok && r.Name == "start_subagent" && r.Agent == "" {
			var o startOutput
			if err := json.Unmarshal([]byte(r.Output), &o); err != nil {
				t.Fatalf("start_subagent output %s: %v", r.Output, err)
			}
			out[r.CallID] = o
		}
	}
	return out
}

func toolOutput(t *testing.T, events []chat.Event) startOutput {
	t.Helper()
	outs := startOutputs(t, events)
	if len(outs) != 1 {
		t.Fatalf("events = %v, want one start_subagent tool_result", names(events))
	}
	for _, o := range outs {
		return o
	}
	return startOutput{}
}

func wantBoundOrigin(t *testing.T, rec *sqltest.Recorder, approved bool) {
	t.Helper()
	origin := callsTo(rec, "INSERT INTO analysis")
	if len(origin) != 1 {
		t.Fatalf("origin inserts = %+v, want one", origin)
	}
	a := origin[0].Args
	if a[1] != contextID || a[2] != sessionID || a[3] != nil || a[4] != "served" || a[5] != "Answer from the context." ||
		a[6] != nil || a[7] != "Summarize the harbor." || a[8] != nil || a[10] != targetID {
		t.Errorf("origin insert args = %v, want the source context, the parent session, no turn, the served model, the system prompt, the instruction, no schema, and the target", a)
	}
	if !approved {
		if a[11] != nil || a[12] != nil || a[13] != nil {
			t.Errorf("approval args = %v, want none for a call a rule allowed", a[11:])
		}
		return
	}
	decision, _ := a[11].(string)
	if _, err := uuid.Parse(decision); err != nil || a[13] != requestID {
		t.Errorf("approval args = %v, want the decision's id and the request's id", a[11:])
	}
	if at, ok := a[12].(time.Time); !ok || at.IsZero() {
		t.Errorf("decided at = %v, want the decision's time", a[12])
	}
	place := callsTo(rec, "INSERT INTO context_item")
	if len(place) != 1 || place[0].Args[0] != targetID {
		t.Errorf("reference inserts = %+v, want the analysis placed in the target", place)
	}
}

func TestTools_BoundAnalysisNormalizesItsTargetToAnID(t *testing.T) {
	s, rec := service(t, target())
	tool := tools(t, s)["start_subagent"]
	if tool.Key != "target" {
		t.Errorf("start_subagent key = %q, want target", tool.Key)
	}
	got, err := tool.Normalize(t.Context(), []byte(boundCall(targetID)))
	if err != nil || string(got) != boundCall(targetID) {
		t.Errorf("Normalize = %s, %v, want the arguments as they are", got, err)
	}
	if read := rec.Calls()[0]; read.Args[0] != targetID {
		t.Errorf("read = %+v, want the target read by id", read)
	}

	s, rec = service(t, contextOf(contexts.Root, "", "root", "explicit"), contextOf(parentID, contexts.Root, "projects", "explicit"), target())
	got, err = tools(t, s)["start_subagent"].Normalize(t.Context(), []byte(boundCall("/projects/harbor")))
	if err != nil || string(got) != boundCall(targetID) {
		t.Errorf("Normalize = %s, %v, want the path rewritten to the target's id", got, err)
	}
	if steps := callsTo(rec, "SELECT id, parent_id, name, kind, filter, created_at FROM context\nWHERE parent_id"); len(steps) != 2 ||
		steps[0].Args[1] != "projects" || steps[1].Args[1] != "harbor" {
		t.Errorf("steps = %+v, want projects, then harbor", steps)
	}
}

func TestTools_BoundAnalysisRefusesAnUnknownTargetOrMalformedArguments(t *testing.T) {
	cases := map[string]struct {
		args      string
		responses []sqltest.Response
		want      string
	}{
		"an unknown id":        {boundCall(targetID), []sqltest.Response{none()}, "no context"},
		"an unknown path":      {boundCall("/nowhere"), []sqltest.Response{contextOf(contexts.Root, "", "root", "explicit"), none()}, "no context"},
		"an empty path name":   {boundCall("a//b"), nil, "empty context name"},
		"no instruction":       {`{"target":"/a","name":"n.md"}`, nil, "instruction is required"},
		"no name":              {`{"target":"/a","instruction":"x"}`, nil, "name is required"},
		"no target":            {`{"instruction":"x","name":"n.md"}`, nil, "target is required"},
		"an unknown parameter": {`{"target":"/a","instruction":"x","name":"n.md","depth":2}`, nil, "parameters the tool declares"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			s, _ := service(t, c.responses...)
			_, err := tools(t, s)["start_subagent"].Normalize(t.Context(), []byte(c.args))
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Errorf("Normalize = %v, want an error naming %q", err, c.want)
			}
		})
	}
}

func TestTools_BoundAnalysisRunsOnlyWithinAnAnswer(t *testing.T) {
	s, _ := service(t)
	if _, err := run(t, tools(t, s)["start_subagent"], boundCall(targetID)); err == nil {
		t.Error("Run = nil, want an error outside an answer")
	}
}

func stopBound(t *testing.T) (string, chat.Interaction) {
	t.Helper()
	opts := agentPolicy(t, 4, toolReply(t, modelCall{ID: "c1", Name: "start_subagent", Args: boundCall("/harbor")}))
	s, rec := serviceWith(t, opts, script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{contextOf(contexts.Root, "", "root", "explicit"), target(), pathRows()},
		stopped(queued(ownID, question)), []sqltest.Response{affected(1)},
	)...)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventMessageStarted, chat.EventToolCall, chat.EventTurnCommitted, chat.EventInteractionRequired}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	required := events[3].Data.(chat.InteractionRequired).Interactions
	if len(required) != 1 || required[0].Name != "start_subagent" || required[0].Arguments != boundCall(targetID) {
		t.Fatalf("interactions = %+v, want the bound analysis, its target named by id", required)
	}
	if got := callsTo(rec, "INSERT INTO chat_session"); len(got) != 0 {
		t.Errorf("child sessions = %+v, want none before the approval", got)
	}
	turn := callsTo(rec, appending)[0].Args[1].(string)
	return turn, required[0]
}

func TestAnswer_TheBoundAnalysisStopsForApprovalByDefault(t *testing.T) {
	stopBound(t)
}

func TestAnswer_AnApprovalStartsTheChildAtOnceAndItsResultWakesTheParent(t *testing.T) {
	turn, pending := stopBound(t)
	g := newAgents([]aitest.Reply{textReply(t, "Started it."), textReply(t, "Saved it.")}, map[string][]aitest.Reply{harborTask: {textReply(t, findings)}})
	s, rec := serviceWith(t, g.policy(t, 4), script(
		approving(turn, pending),
		read(turn),
		[]sqltest.Response{contextOf(contexts.Root, "", "root", "explicit"), target(), pathRows()},
		childStarted(childID), waiting(),
		[]sqltest.Response{affected(1), affected(1), sessionRows(sessionID), affected(1), eventWritten(), eventWritten()},
		claimed(), committed(),
		childCommitted(childID, false), analysisSaved("harbor.md"), childEnded(),
		claimed(), delivering(), released(),
	)...)
	a := resumeAnswer(t, s, chat.Decision{CallID: "c1", Decision: chat.DecisionApprove})
	events, err := answerWith(web.WithRequestID(t.Context(), requestID), a, every(g.started(map[string]string{"c1": harborTask}), g.openAfter(map[int]string{1: harborTask})))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventSubagentStarted, chat.EventToolResult, chat.EventTurnCommitted, chat.EventTextDelta, chat.EventTurnCommitted,
		chat.EventTextDelta, chat.EventTurnCommitted, chat.EventSubagentFinished,
		chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if out := toolOutput(t, events); out != (startOutput{SubagentID: childID, Target: targetID, Name: "harbor.md", Status: "running"}) {
		t.Errorf("output = %+v, want the child's id, the target, the name, and running", out)
	}
	if got := events[7].Data.(chat.SubagentFinished); got != (chat.SubagentFinished{Agent: childID, Status: chat.ChildFinished, ItemID: itemID}) {
		t.Errorf("subagent_finished = %+v, want the child finished with its analysis", got)
	}
	child := callsTo(rec, "INSERT INTO chat_session")
	if len(child) != 1 || child[0].Args[1] != targetID || child[0].Args[2] != sessionID || child[0].Args[3] != 1 || child[0].Args[4] != "c1" || child[0].Args[5] != "harbor.md" || child[0].Args[6] != harborTask {
		t.Fatalf("child inserts = %+v, want one under the target, naming the parent, the call's turn, the call, the name, and the instruction", child)
	}
	ended := callsTo(rec, "UPDATE chat_session SET status")
	if len(ended) != 1 || ended[0].Args[0] != "finished" || ended[0].Args[1] != itemID || ended[0].Args[2] != childID {
		t.Fatalf("child ends = %+v, want the child finished with its analysis", ended)
	}
	first := g.requests(false)[0]
	if got := roles(first.Messages); !reflect.DeepEqual(got, []string{"system", "user"}) || first.Messages[1].Text != harborTask {
		t.Errorf("child's model call = %+v, want the system prompt and the instruction alone", first.Messages)
	}
	main := g.requests(true)
	if len(main) != 2 || len(results(main[0])) != 0 {
		t.Fatalf("main model calls = %d, want 2, the first before the result", len(main))
	}
	if got := results(main[1]); len(got) != 1 || got[0] != (subagentResult{SubagentID: childID, Target: targetID, Name: "harbor.md", Status: "finished", ItemID: itemID, Content: findings}) {
		t.Errorf("results = %+v, want the child's result delivered ahead of the next call", got)
	}
	kept := callsTo(rec, "INSERT INTO chat_child_result")
	if len(kept) != 1 || kept[0].Args[1] != childID || kept[0].Args[2] != main[1].Messages[len(main[1].Messages)-1].Text {
		t.Fatalf("held results = %+v, want the child's result held as it ended", kept)
	}
	if got := callsTo(rec, "DELETE FROM chat_child_result"); len(got) != 1 || got[0].Args[0] != kept[0].Args[0] || got[0].Args[1] != sessionID {
		t.Errorf("deliveries = %+v, want the result deleted once, with the turn taking it", got)
	}
	appends := callsTo(rec, appending)
	if len(appends) != 4 || appends[0].Args[0] != sessionID || appends[1].Args[0] != sessionID || appends[2].Args[0] != childID || appends[3].Args[0] != sessionID {
		t.Fatalf("appends = %+v, want the parent's decided call and answer, the child's turn, then the parent's next", appends)
	}
	wantBoundOrigin(t, rec, true)
	var types []string
	for _, e := range outboxtest.Committed(t, rec) {
		types = append(types, e.Type)
	}
	wantTypes := []string{chat.ChatInteractionDecided.Type(), chat.ChatTurnCommitted.Type(), chat.ChatTurnCommitted.Type(), "mikoshi.item.created", "mikoshi.context.item.added", chat.ChatTurnCommitted.Type()}
	if !reflect.DeepEqual(types, wantTypes) {
		t.Errorf("events committed = %v, want %v: the child's turn emits none", types, wantTypes)
	}
}

func TestAnswer_SubAgentsRunAtOnceUpToTheLimitAndTheirResultsWakeTheParent(t *testing.T) {
	g := newAgents(
		[]aitest.Reply{
			toolReply(t,
				modelCall{ID: "c1", Name: "start_subagent", Args: subagentCall(targetID, harborTask, "harbor.md")},
				modelCall{ID: "c2", Name: "start_subagent", Args: subagentCall(targetID, meadowTask, "meadow.md")},
				modelCall{ID: "c3", Name: "start_subagent", Args: subagentCall(targetID, "Summarize the river.", "river.md")},
			),
			textReply(t, "Waiting."), textReply(t, "One is done."), textReply(t, "Both are done."),
		},
		map[string][]aitest.Reply{
			harborTask: {textReply(t, findings)},
			meadowTask: {textReply(t, findings)},
		},
	)
	s, rec := serviceWith(t, g.policy(t, 6), script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{target(), allowBound()}, childStarted(childID), waiting(),
		[]sqltest.Response{target(), allowBound()}, childStarted(childB), waiting(),
		[]sqltest.Response{target(), allowBound()},
		committed(queued(ownID, question)),
		claimed(), committed(),
		childCommitted(childID, false), analysisSaved("harbor.md"), childEnded(),
		claimed(), delivering(),
		childCommitted(childB, false), analysisSaved("meadow.md"), childEnded(),
		claimed(), delivering(), released(),
	)...)
	events, err := answerWith(t.Context(), beginAnswer(t, s), every(g.started(map[string]string{"c1": harborTask, "c2": meadowTask}), g.openAfter(map[int]string{2: harborTask, 3: meadowTask})))
	if err != nil {
		t.Fatal(err)
	}
	if names(events)[len(events)-1] != chat.EventDone {
		t.Fatalf("events = %v, want done last", names(events))
	}
	outs := startOutputs(t, events)
	if outs["c1"] != (startOutput{SubagentID: childID, Target: targetID, Name: "harbor.md", Status: "running"}) ||
		outs["c2"] != (startOutput{SubagentID: childB, Target: targetID, Name: "meadow.md", Status: "running"}) {
		t.Errorf("outputs = %+v, want each child's id, target, name, and running at once", outs)
	}
	if refused := outs["c3"].Error; !strings.Contains(refused, "at most 2") || !strings.Contains(refused, childID) || !strings.Contains(refused, childB) {
		t.Errorf("third output = %+v, want a refusal naming the limit and the running children's ids", outs["c3"])
	}
	var started, finished []int
	for i, e := range events {
		switch d := e.Data.(type) {
		case chat.SubagentStarted:
			started = append(started, i)
			if d.CallID == "c1" && d != (chat.SubagentStarted{Agent: childID, CallID: "c1", Target: targetID, Name: "harbor.md"}) {
				t.Errorf("subagent_started = %+v, want the first child's", d)
			}
		case chat.SubagentFinished:
			finished = append(finished, i)
		}
	}
	if len(started) != 2 || len(finished) != 2 || started[1] > finished[0] {
		t.Fatalf("events = %v, want both subagent_started before either subagent_finished", names(events))
	}
	wantChild := []string{chat.EventSubagentStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventSubagentFinished}
	for _, id := range []string{childID, childB} {
		if got := agentEvents(events, id); !reflect.DeepEqual(got, wantChild) {
			t.Errorf("child %s's events = %v, want %v, each carrying its id", id, got, wantChild)
		}
	}
	main := g.requests(true)
	if len(main) != 4 {
		t.Fatalf("main model calls = %d, want 4", len(main))
	}
	if got := results(main[2]); len(got) != 1 || got[0].SubagentID != childID || got[0].Status != "finished" || got[0].ItemID != itemID || got[0].Content != findings {
		t.Errorf("third call's results = %+v, want the first child's", got)
	}
	if got := results(main[3]); len(got) != 2 || got[1].SubagentID != childB || got[1].Name != "meadow.md" {
		t.Errorf("fourth call's results = %+v, want the second child's after the first's", got)
	}
	paragraph := "The tool answers at once with the sub-agent's id, and the sub-agent works while you go on; at most 2 run at once."
	for _, req := range main {
		if sys := req.Messages[0].Text; !strings.HasPrefix(sys, "Answer from the context.\n\nYou can start a sub-agent") || !strings.Contains(sys, paragraph) {
			t.Errorf("main system prompt = %q, want the system prompt, then the sub-agents' paragraph with the limit", sys)
		}
	}
	for _, req := range g.requests(false) {
		if sys := req.Messages[0].Text; sys != "Answer from the context." {
			t.Errorf("child system prompt = %q, want the system prompt alone", sys)
		}
		if got := toolNames(t, req); !reflect.DeepEqual(got, []string{"search", "list", "read", "history"}) {
			t.Errorf("child tools = %v, want search, list, read, and history, without start_subagent", got)
		}
	}
	if got := toolNames(t, main[0]); !slices.Contains(got, "start_subagent") {
		t.Errorf("main tools = %v, want start_subagent among them", got)
	}
	if child := callsTo(rec, "INSERT INTO chat_session"); len(child) != 2 {
		t.Errorf("child inserts = %d, want 2: the refused call starts none", len(child))
	}
	if got := callsTo(rec, "INSERT INTO analysis"); len(got) != 2 {
		t.Errorf("analysis inserts = %d, want one per child", len(got))
	}
}

func TestAnswer_ADenyRuleOnTheTargetRefusesTheBoundAnalysis(t *testing.T) {
	opts := agentPolicy(t, 4, toolReply(t, modelCall{ID: "c1", Name: "start_subagent", Args: boundCall(targetID)}), textReply(t, "Refused."))
	s, rec := serviceWith(t, opts, script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{target(), pathRows(
			stepRule{Context: contextID},
			stepRule{Context: contexts.Root, Depth: 1, ID: ruleA, Tool: "start_subagent", Argument: "target", Values: `["` + targetID + `"]`, Effect: agent.Deny},
		)},
		committed(queued(ownID, question)),
		claimed(), committed(), released(),
	)...)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	if out := toolOutput(t, events); !strings.Contains(out.Error, "denies") {
		t.Errorf("output = %+v, want the policy's denial", out)
	}
	if got := callsTo(rec, "INSERT INTO chat_session"); len(got) != 0 {
		t.Errorf("child sessions = %+v, want none", got)
	}
}

func TestAnswer_AnUnknownTargetIsAnErrorOutput(t *testing.T) {
	opts := agentPolicy(t, 4, toolReply(t, modelCall{ID: "c1", Name: "start_subagent", Args: boundCall(targetID)}), textReply(t, "No such context."))
	s, rec := serviceWith(t, opts, script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{none()},
		committed(queued(ownID, question)),
		claimed(), committed(), released(),
	)...)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	if out := toolOutput(t, events); !strings.Contains(out.Error, "no context") {
		t.Errorf("output = %+v, want the unknown target named", out)
	}
	if got := callsTo(rec, "WITH RECURSIVE up"); len(got) != 0 {
		t.Errorf("policy walks = %d, want none: an unknown target is refused before the check", len(got))
	}
}

func askRead() sqltest.Response {
	return pathRows(stepRule{Context: targetID, ID: ruleB, Tool: "read", Effect: agent.Ask}, stepRule{Context: contexts.Root, Depth: 1})
}

func TestAnswer_ATargetThatNamesAnotherContextSinceTheApprovalIsRefused(t *testing.T) {
	turn, pending := stopBound(t)
	const movedID = "0190a5d1-7a2b-7c3d-8e4f-0000000000c8"
	s, rec := serviceWith(t, agentPolicy(t, 4, textReply(t, "It moved.")), script(
		approving(turn, pending),
		read(turn),
		[]sqltest.Response{contextOf(contexts.Root, "", "root", "explicit"), contextOf(movedID, contexts.Root, "harbor", "explicit"), pathRows()},
		[]sqltest.Response{affected(1), affected(1), sessionRows(sessionID), affected(1), eventWritten(), eventWritten()},
		claimed(), committed(), released(),
	)...)
	a := resumeAnswer(t, s, chat.Decision{CallID: "c1", Decision: chat.DecisionApprove})
	events, err := answer(web.WithRequestID(t.Context(), requestID), a)
	if err != nil {
		t.Fatal(err)
	}
	if out := toolOutput(t, events); !strings.Contains(out.Error, "another context than the one approved") {
		t.Errorf("output = %+v, want the refusal of a target that moved", out)
	}
	if got := callsTo(rec, "INSERT INTO chat_session"); len(got) != 0 {
		t.Errorf("child sessions = %+v, want none", got)
	}
}

func subagentStatus(status chat.ChildStatus) sqltest.Response {
	return sqltest.Response{Columns: []string{"status"}, Rows: [][]driver.Value{{string(status)}}}
}

type routed struct {
	chat.QueuedMessage
	to     string
	status chat.ChildStatus
}

func routedRows(messages ...routed) sqltest.Response {
	r := sqltest.Response{Columns: []string{"id", "text", "interrupt", "queued_at", "child_session_id", "status"}}
	for _, m := range messages {
		var to, status driver.Value
		if m.to != "" {
			to, status = m.to, string(m.status)
		}
		r.Rows = append(r.Rows, []driver.Value{m.ID, m.Text, m.Interrupt, stamp, to, status})
	}
	return r
}

func targetedRows(child string, status chat.ChildStatus, messages ...chat.QueuedMessage) sqltest.Response {
	var out []routed
	for _, m := range messages {
		out = append(out, routed{QueuedMessage: m, to: child, status: status})
	}
	return routedRows(out...)
}

func sendAfter(t *testing.T, s *chat.Service, call int, in chat.SendMessage, then func()) (func(chat.Event), chan *chat.QueuedMessage) {
	t.Helper()
	sent := make(chan *chat.QueuedMessage, 1)
	return func(e chat.Event) {
		if c, ok := e.Data.(chat.TurnCommitted); ok && c.Agent == "" && c.Call == call {
			go func() {
				a, msg, err := s.Begin(t.Context(), contextID, sessionID, in)
				if err != nil || a != nil {
					t.Errorf("Begin = %v, %v, want the message queued", a, err)
				}
				sent <- msg
				if then != nil {
					then()
				}
			}()
		}
	}, sent
}

func TestAnswer_APlainMessageIsTakenAtOnceWhileTheMainAgentWaitsOnlyOnSubAgents(t *testing.T) {
	const next = "and the meadow?"
	g := newAgents(
		[]aitest.Reply{
			toolReply(t, modelCall{ID: "c1", Name: "start_subagent", Args: boundCall(targetID)}),
			textReply(t, "Waiting."), textReply(t, "The meadow comes next."), textReply(t, "Done."),
		},
		map[string][]aitest.Reply{harborTask: {textReply(t, findings)}},
	)
	s, rec := serviceWith(t, g.policy(t, 6), script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{target(), allowBound()}, childStarted(childID), waiting(),
		committed(queued(ownID, question)),
		claimed(), committed(),
		[]sqltest.Response{affected(1), affected(0), queuedRows(queued(queuedID, next))},
		claimed(queued(queuedID, next)), committed(queued(queuedID, next)),
		childCommitted(childID, false), analysisSaved("harbor.md"), childEnded(),
		claimed(), delivering(), released(),
	)...)
	send, sent := sendAfter(t, s, 2, chat.SendMessage{Text: next}, nil)
	opens := g.openAfter(map[int]string{3: harborTask})
	events, err := answerWith(t.Context(), beginAnswer(t, s), every(g.started(map[string]string{"c1": harborTask}), send, opens))
	if err != nil {
		t.Fatal(err)
	}
	if msg := <-sent; msg == nil || *msg != queued(queuedID, next) {
		t.Errorf("queued = %+v, want the message queued", msg)
	}
	at := slices.IndexFunc(events, func(e chat.Event) bool {
		d, ok := e.Data.(chat.MessageStarted)
		return ok && d == chat.MessageStarted{ID: queuedID, Text: next}
	})
	finished := slices.IndexFunc(events, func(e chat.Event) bool { return e.Name == chat.EventSubagentFinished })
	if at < 0 || finished < 0 || at > finished {
		t.Fatalf("events = %v, want the message started before the sub-agent finished", names(events))
	}
	main := g.requests(true)
	if len(main) != 4 || main[2].Messages[len(main[2].Messages)-1].Text != next || len(results(main[2])) != 0 {
		t.Errorf("main model calls = %d, want the third to take the message ahead of any result", len(main))
	}
	if got := callsTo(rec, "INSERT INTO chat_queued_message"); len(got) != 2 || got[1].Args[4] != nil {
		t.Errorf("queuing = %+v, want the message queued for the main agent", got)
	}
}

func TestAnswer_AMessageToARunningSubAgentIsTakenAtItsNextModelCall(t *testing.T) {
	const relay = "Look at the lighthouse too."
	g := newAgents(
		[]aitest.Reply{toolReply(t, modelCall{ID: "c1", Name: "start_subagent", Args: boundCall(targetID)}), textReply(t, "Waiting."), textReply(t, "Done.")},
		map[string][]aitest.Reply{harborTask: {toolReply(t, modelCall{ID: "k1", Name: "nope", Args: `{}`}), textReply(t, findings)}},
	)
	targeted := queued(queuedID, relay)
	s, rec := serviceWith(t, g.policy(t, 6), script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{target(), allowBound()}, childStarted(childID), waiting(),
		committed(queued(ownID, question)),
		claimed(), committed(),
		[]sqltest.Response{affected(1), subagentStatus(chat.ChildRunning), queuedRows(targeted)},
		childCommitted(childID, false),
		[]sqltest.Response{affected(1), targetedRows(childID, chat.ChildRunning, targeted), affected(1)},
		[]sqltest.Response{affected(1), affected(1), childRow(childID), affected(1)},
		analysisSaved("harbor.md"), childEnded(),
		claimed(), delivering(), released(),
	)...)
	send, sent := sendAfter(t, s, 2, chat.SendMessage{Text: relay, To: childID}, func() { g.open(harborTask) })
	events, err := answerWith(t.Context(), beginAnswer(t, s), every(g.started(map[string]string{"c1": harborTask}), send))
	if err != nil {
		t.Fatal(err)
	}
	if msg := <-sent; msg == nil || *msg != targeted {
		t.Errorf("queued = %+v, want the message queued for the sub-agent", msg)
	}
	want := []string{
		chat.EventSubagentStarted, chat.EventToolCall, chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventSubagentFinished,
	}
	if got := agentEvents(events, childID); !reflect.DeepEqual(got, want) {
		t.Fatalf("child's events = %v, want %v", got, want)
	}
	if !slices.ContainsFunc(events, func(e chat.Event) bool {
		d, ok := e.Data.(chat.MessageStarted)
		return ok && d == chat.MessageStarted{ID: queuedID, Text: relay, Agent: childID}
	}) {
		t.Errorf("events = %v, want the message started by the sub-agent", names(events))
	}
	child := g.requests(false)
	if len(child) != 2 || child[1].Messages[len(child[1].Messages)-1].Text != relay {
		t.Fatalf("child model calls = %d, want the second to take the message", len(child))
	}
	for _, req := range g.requests(true) {
		for _, m := range req.Messages {
			if m.Text == relay {
				t.Error("the main agent took the sub-agent's message")
			}
		}
	}
	if got := callsTo(rec, "INSERT INTO chat_queued_message"); len(got) != 2 || got[1].Args[4] != childID {
		t.Errorf("queuing = %+v, want the message queued for the sub-agent", got)
	}
	if got := callsTo(rec, "UPDATE chat_session\nSET lease_holder"); len(got) != 1 {
		t.Errorf("lease takes = %d, want only the answer's: a message to a running sub-agent takes none", len(got))
	}
	if got := callsTo(rec, "DELETE FROM chat_queued_message"); len(got) != 2 || got[1].Args[0] != sessionID || got[1].Args[1] != queuedID {
		t.Errorf("dequeues = %+v, want the message dequeued with the sub-agent's turn", got)
	}
}

func TestAnswer_AMessageToAFinishedSubAgentReachesTheMainAgentWithANote(t *testing.T) {
	const text = "Add the tides."
	seen := new(requests)
	s, rec := serviceWith(t, recordingPolicy(t, 2, seen, textReply(t, "I will resume it.")), script(
		[]sqltest.Response{affected(1), subagentStatus(chat.ChildFinished), affected(1), queuedRows(queued(ownID, text))},
		read(),
		[]sqltest.Response{affected(1), targetedRows(childID, chat.ChildFinished, queued(ownID, text)), affected(1)},
		committed(queued(ownID, text)), released(),
	)...)
	a, msg, err := s.Begin(t.Context(), contextID, sessionID, chat.SendMessage{Text: text, To: childID})
	if err != nil || a == nil || msg != nil {
		t.Fatalf("Begin = %v, %+v, %v, want an answer", a, msg, err)
	}
	events, err := answer(t.Context(), a)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventMessageRedirected, chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := events[0].Data.(chat.MessageRedirected); got != (chat.MessageRedirected{Agent: childID, Status: chat.ChildFinished}) {
		t.Errorf("message_redirected = %+v, want the sub-agent and its status", got)
	}
	if got := events[1].Data.(chat.MessageStarted); got != (chat.MessageStarted{ID: ownID, Text: text}) {
		t.Errorf("message_started = %+v, want the person's text, the main agent's", got)
	}
	note := "(service) This message was sent to sub-agent " + childID + ", which is finished:\n\n" + text
	if calls := seen.Messages(); len(calls) != 1 || calls[0][len(calls[0])-1].Text != note {
		t.Errorf("model calls = %v, want the message with the service's note", calls)
	}
	if got := callsTo(rec, "INSERT INTO chat_queued_message"); len(got) != 1 || got[0].Args[4] != childID {
		t.Errorf("queuing = %+v, want the message queued naming the sub-agent", got)
	}
}

func TestAnswer_AMessageToAPausedSubAgentIsHeldForIt(t *testing.T) {
	const text = "Read the second file first."
	held := queued(queuedID, text)
	s, rec := serviceWith(t, agentPolicy(t, 2, textReply(t, "Here.")), script(
		[]sqltest.Response{affected(1), subagentStatus(chat.ChildPaused), queuedRows(held)},
		begun(), read(),
		[]sqltest.Response{affected(1), routedRows(routed{QueuedMessage: queued(ownID, question)}, routed{held, childID, chat.ChildPaused}), affected(1)},
		committed(queued(ownID, question)),
		[]sqltest.Response{affected(1), targetedRows(childID, chat.ChildPaused, held), affected(1)},
	)...)
	a, msg, err := s.Begin(t.Context(), contextID, sessionID, chat.SendMessage{Text: text, To: childID})
	if err != nil || a != nil || msg == nil || *msg != held {
		t.Fatalf("Begin = %v, %+v, %v, want the message queued", a, msg, err)
	}
	sameOps(t, rec, begin, x, q, q, commit)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	if got := started(t, events); len(got) != 1 || got[0].Text != question {
		t.Errorf("messages started = %+v, want the main agent's alone", got)
	}
	if names(events)[len(events)-1] != chat.EventDone {
		t.Errorf("events = %v, want done: the held message does not keep the answer", names(events))
	}
	if marks := callsTo(rec, "UPDATE chat_queued_message SET holder"); len(marks) != 1 || len(marks[0].Args) != 3 || marks[0].Args[2] != ownID {
		t.Errorf("marks = %+v, want only the main agent's message taken", marks)
	}
}

func TestAnswer_AMessageToNoSubAgentOfTheSessionIsNotFound(t *testing.T) {
	s, rec := serviceWith(t, agentPolicy(t, 1, textReply(t, "never")), affected(1), none())
	_, _, err := s.Begin(t.Context(), contextID, sessionID, chat.SendMessage{Text: "hi", To: childID})
	if !errors.Is(err, chat.ErrSubagentNotFound) {
		t.Errorf("Begin = %v, want ErrSubagentNotFound", err)
	}
	sameOps(t, rec, begin, x, q, rollback)
	if got := rec.Calls()[2]; got.Args[0] != childID || got.Args[1] != sessionID {
		t.Errorf("read = %+v, want the sub-agent read among the session's children", got)
	}
	s, rec = serviceWith(t, agentPolicy(t, 1, textReply(t, "never")))
	if _, _, err := s.Begin(t.Context(), contextID, sessionID, chat.SendMessage{Text: "hi", To: "x"}); !errors.Is(err, chat.ErrValidation) {
		t.Errorf("Begin to a malformed id = %v, want ErrValidation", err)
	}
	sameOps(t, rec)
}

const (
	previousID = "0190a5d1-7a2b-7c3d-8e4f-0000000000d9"
	childC     = "0190a5d1-7a2b-7c3d-8e4f-0000000000ab"
	tides      = "Add the tides."
)

func relayCall(id, text string) string {
	return `{"subagent_id":"` + id + `","text":"` + text + `"}`
}

func stopCall(id string) string {
	return `{"subagent_id":"` + id + `"}`
}

func childRun(status chat.ChildStatus, item string, approval bool) sqltest.Response {
	var itemID, decision, decided, request driver.Value
	if item != "" {
		itemID = item
	}
	if approval {
		decision, decided, request = "0190a5d1-7a2b-7c3d-8e4f-0000000000b8", stamp, "req-0"
	}
	return sqltest.Response{
		Columns: []string{"status", "call_id", "target", "name", "instruction", "item_id", "decision_id", "decided_at", "request_id"},
		Rows:    [][]driver.Value{{string(status), "c1", targetID, "harbor.md", harborTask, itemID, decision, decided, request}},
	}
}

func childTurns(t *testing.T) []sqltest.Response {
	t.Helper()
	answered := map[string]any{"type": "message", "role": "assistant", "content": []any{map[string]any{"type": "output_text", "text": findings}}}
	return []sqltest.Response{childRow(childID), turnRows(
		turnJSON(t, userItem(harborTask), callItem("k1", "nope", `{}`), map[string]any{"type": "function_call_output", "call_id": "k1", "output": `{"error":"unknown"}`}),
		turnJSON(t, answered),
	)}
}

func toolResults(events []chat.Event, tool string) map[string]string {
	out := map[string]string{}
	for _, e := range events {
		if r, ok := e.Data.(chat.ToolResult); ok && r.Name == tool && r.Agent == "" {
			out[r.CallID] = r.Output
		}
	}
	return out
}

func TestAnswer_ARelayToARunningSubAgentIsTakenAtItsNextModelCall(t *testing.T) {
	g := newAgents(
		[]aitest.Reply{
			toolReply(t, modelCall{ID: "c1", Name: "start_subagent", Args: boundCall(targetID)}),
			toolReply(t, modelCall{ID: "r1", Name: "relay_to_subagent", Args: relayCall(childID, tides)}),
			textReply(t, "Waiting."), textReply(t, "Done."),
		},
		map[string][]aitest.Reply{harborTask: {toolReply(t, modelCall{ID: "k1", Name: "nope", Args: `{}`}), textReply(t, findings)}},
	)
	relayed := queued(queuedID, tides)
	s, rec := serviceWith(t, g.policy(t, 6), script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{target(), allowBound()}, childStarted(childID), waiting(),
		committed(queued(ownID, question)),
		claimed(),
		[]sqltest.Response{pathRows(), childRun(chat.ChildRunning, "", false), affected(1), queuedRows(relayed)},
		committed(),
		claimed(), committed(),
		childCommitted(childID, false),
		[]sqltest.Response{affected(1), targetedRows(childID, chat.ChildRunning, relayed), affected(1)},
		[]sqltest.Response{affected(1), affected(1), childRow(childID), affected(1)},
		analysisSaved("harbor.md"), childEnded(),
		claimed(), delivering(), released(),
	)...)
	events, err := answerWith(t.Context(), beginAnswer(t, s), every(g.started(map[string]string{"c1": harborTask}), g.openAfter(map[int]string{3: harborTask})))
	if err != nil {
		t.Fatal(err)
	}
	if out := toolResults(events, "relay_to_subagent")["r1"]; out != `{"subagent_id":"`+childID+`","status":"running","queued":true}` {
		t.Errorf("relay output = %s, want the message acknowledged as queued", out)
	}
	child := g.requests(false)
	if len(child) != 2 || child[1].Messages[len(child[1].Messages)-1].Text != tides {
		t.Fatalf("child model calls = %d, want the second to take the relayed message", len(child))
	}
	for _, req := range child {
		if got := toolNames(t, req); !reflect.DeepEqual(got, []string{"search", "list", "read", "history"}) {
			t.Errorf("child tools = %v, want search, list, read, and history, without save_analysis, relay_to_subagent, or stop_subagent", got)
		}
	}
	if got := toolNames(t, g.requests(true)[0]); !slices.Contains(got, "save_analysis") || !slices.Contains(got, "relay_to_subagent") || !slices.Contains(got, "stop_subagent") {
		t.Errorf("main tools = %v, want save_analysis, relay_to_subagent, and stop_subagent among them", got)
	}
	if got := agentEvents(events, childID); !slices.Contains(got, chat.EventMessageStarted) {
		t.Errorf("child's events = %v, want the relayed message started by the sub-agent", got)
	}
	queuing := callsTo(rec, "INSERT INTO chat_queued_message")
	if len(queuing) != 2 || queuing[1].Args[1] != sessionID || queuing[1].Args[2] != tides || queuing[1].Args[3] != false || queuing[1].Args[4] != childID {
		t.Errorf("queuing = %+v, want the relayed message queued on the session for the sub-agent", queuing)
	}
	if got := callsTo(rec, "UPDATE chat_session SET status = 'running'"); len(got) != 0 {
		t.Errorf("resumes = %+v, want none for a running sub-agent", got)
	}
}

func TestAnswer_ARelayToAFinishedSubAgentResumesItFromItsTurnsAndSavesANewAnalysis(t *testing.T) {
	g := newAgents(
		[]aitest.Reply{
			toolReply(t, modelCall{ID: "r1", Name: "relay_to_subagent", Args: relayCall(childID, tides)}),
			textReply(t, "Waiting."), textReply(t, "Done."),
		},
		map[string][]aitest.Reply{harborTask: {
			toolReply(t, modelCall{ID: "k2", Name: "nope", Args: `{}`}), toolReply(t, modelCall{ID: "k3", Name: "nope", Args: `{}`}), textReply(t, findings),
		}},
	)
	askStart := pathRows(
		stepRule{Context: contextID, ID: ruleA, Tool: "start_subagent", Effect: agent.Ask},
		stepRule{Context: contexts.Root, Depth: 1},
	)
	s, rec := serviceWith(t, g.policy(t, 3), script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{pathRows(), childRun(chat.ChildFinished, previousID, true)}, childTurns(t), []sqltest.Response{askStart, affected(1)}, waiting(),
		committed(queued(ownID, question)),
		claimed(), committed(),
		childCommitted(childID, false),
		[]sqltest.Response{affected(1), queuedRows()}, childCommitted(childID, false),
		[]sqltest.Response{affected(1), queuedRows()}, childCommitted(childID, false),
		analysisSaved("harbor.md"), childEnded(),
		claimed(), delivering(), released(),
	)...)
	ctx := web.WithRequestID(t.Context(), requestID)
	events, err := answerWith(ctx, beginAnswer(t, s), every(g.started(map[string]string{"r1": harborTask}), g.openAfter(map[int]string{2: harborTask})))
	if err != nil {
		t.Fatal(err)
	}
	var out startOutput
	if err := json.Unmarshal([]byte(toolResults(events, "relay_to_subagent")["r1"]), &out); err != nil ||
		out != (startOutput{SubagentID: childID, Target: targetID, Name: "harbor.md", Status: "running"}) {
		t.Errorf("relay output = %+v, %v, want the shape of a start: the child's id, the target, the name, and running", out, err)
	}
	var started []chat.SubagentStarted
	for _, e := range events {
		if d, ok := e.Data.(chat.SubagentStarted); ok {
			started = append(started, d)
		}
	}
	if len(started) != 1 || started[0] != (chat.SubagentStarted{Agent: childID, CallID: "r1", Target: targetID, Name: "harbor.md"}) {
		t.Errorf("subagent_started = %+v, want the child started again by the relay's call", started)
	}
	resumed := callsTo(rec, "UPDATE chat_session SET status = 'running'")
	if len(resumed) != 1 || resumed[0].Args[0] != tides || resumed[0].Args[1] != childID || resumed[0].Args[2] != sessionID {
		t.Fatalf("resumes = %+v, want the child run again on the relayed message", resumed)
	}
	child := g.requests(false)
	if len(child) != 3 {
		t.Fatalf("child model calls = %d, want 3 under a fresh max_calls of 3 after its two stored turns", len(child))
	}
	if got := roles(child[0].Messages); !reflect.DeepEqual(got, []string{"system", "user", "assistant", "tool", "assistant", "user"}) ||
		child[0].Messages[len(child[0].Messages)-1].Text != tides {
		t.Errorf("child's first call = %v, want its stored turns, then the relayed message", got)
	}
	origin := callsTo(rec, "INSERT INTO analysis")
	if len(origin) != 1 {
		t.Fatalf("origin inserts = %+v, want one", origin)
	}
	a := origin[0].Args
	if a[1] != contextID || a[2] != sessionID || a[7] != tides || a[10] != targetID {
		t.Errorf("origin args = %v, want the source, the parent session, the relayed message as the instruction, and the target", a)
	}
	if a[11] != "0190a5d1-7a2b-7c3d-8e4f-0000000000b8" || a[13] != "req-0" {
		t.Errorf("approval args = %v, want the original call's approval under the ask rule", a[11:14])
	}
	if a[14] != childID || a[15] != previousID {
		t.Errorf("sub-agent args = %v, want the child session and the analysis it continues", a[14:])
	}
	if place := callsTo(rec, "INSERT INTO context_item"); len(place) != 1 || place[0].Args[0] != targetID {
		t.Errorf("reference inserts = %+v, want the analysis placed in the target", place)
	}
	ended := callsTo(rec, "UPDATE chat_session SET status = CAST")
	if len(ended) != 1 || ended[0].Args[0] != "finished" || ended[0].Args[1] != itemID {
		t.Errorf("child ends = %+v, want the child finished with its new analysis", ended)
	}
	created := 0
	for _, e := range outboxtest.Committed(t, rec) {
		if e.Type != "mikoshi.item.created" {
			continue
		}
		created++
		var data struct {
			Origin map[string]any `json:"origin"`
		}
		if err := json.Unmarshal(e.Data, &data); err != nil {
			t.Fatal(err)
		}
		if data.Origin["subagent_session_id"] != childID || data.Origin["continues"] != previousID {
			t.Errorf("item.created origin = %v, want the sub-agent and the analysis it continues", data.Origin)
		}
	}
	if created != 1 {
		t.Errorf("item.created events = %d, want the new analysis's one", created)
	}
	main := g.requests(true)
	if got := results(main[len(main)-1]); len(got) != 1 || got[0].Status != "finished" || got[0].ItemID != itemID {
		t.Errorf("results = %+v, want the resumed child's", got)
	}
}

func TestAnswer_AResumeOverTheLimitIsRefused(t *testing.T) {
	g := newAgents(
		[]aitest.Reply{
			toolReply(t,
				modelCall{ID: "c1", Name: "start_subagent", Args: boundCall(targetID)},
				modelCall{ID: "r1", Name: "relay_to_subagent", Args: relayCall(childC, tides)},
			),
			textReply(t, "Waiting."), textReply(t, "Done."),
		},
		map[string][]aitest.Reply{harborTask: {textReply(t, findings)}},
	)
	opts := g.policy(t, 4)
	opts.MaxSubagents = 1
	s, rec := serviceWith(t, opts, script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{target(), allowBound()}, childStarted(childID), waiting(),
		[]sqltest.Response{pathRows(), childRun(chat.ChildFinished, previousID, false)},
		committed(queued(ownID, question)),
		claimed(), committed(),
		childCommitted(childID, false), analysisSaved("harbor.md"), childEnded(),
		claimed(), delivering(), released(),
	)...)
	events, err := answerWith(t.Context(), beginAnswer(t, s), every(g.started(map[string]string{"c1": harborTask}), g.openAfter(map[int]string{2: harborTask})))
	if err != nil {
		t.Fatal(err)
	}
	if out := toolResults(events, "relay_to_subagent")["r1"]; !strings.Contains(out, "at most 1") || !strings.Contains(out, childID) {
		t.Errorf("relay output = %s, want a refusal naming the limit and the running child", out)
	}
	if got := callsTo(rec, "UPDATE chat_session SET status = 'running'"); len(got) != 0 {
		t.Errorf("resumes = %+v, want none over the limit", got)
	}
}

func TestAnswer_ADenyRuleAddedSinceTheStartRefusesTheResume(t *testing.T) {
	opts := agentPolicy(t, 4, toolReply(t, modelCall{ID: "r1", Name: "relay_to_subagent", Args: relayCall(childID, tides)}), textReply(t, "Refused."))
	s, rec := serviceWith(t, opts, script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{pathRows(), childRun(chat.ChildFinished, previousID, true)}, childTurns(t),
		[]sqltest.Response{pathRows(
			stepRule{Context: contextID},
			stepRule{Context: contexts.Root, Depth: 1, ID: ruleA, Tool: "start_subagent", Argument: "target", Values: `["` + targetID + `"]`, Effect: agent.Deny},
		)},
		committed(queued(ownID, question)),
		claimed(), committed(), released(),
	)...)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	if out := toolResults(events, "relay_to_subagent")["r1"]; !strings.Contains(out, "denies") || !strings.Contains(out, childID) {
		t.Errorf("relay output = %s, want the policy's denial naming the sub-agent", out)
	}
	if got := callsTo(rec, "UPDATE chat_session SET status = 'running'"); len(got) != 0 {
		t.Errorf("resumes = %+v, want none", got)
	}
	if slices.ContainsFunc(events, func(e chat.Event) bool { return e.Name == chat.EventSubagentStarted }) {
		t.Errorf("events = %v, want no subagent_started", names(events))
	}
}

func TestAnswer_StopCancelsARunningSubAgentWhichSavesNothing(t *testing.T) {
	g := newAgents(
		[]aitest.Reply{
			toolReply(t, modelCall{ID: "c1", Name: "start_subagent", Args: boundCall(targetID)}),
			toolReply(t, modelCall{ID: "s1", Name: "stop_subagent", Args: stopCall(childID)}),
			textReply(t, "Stopped."),
		},
		map[string][]aitest.Reply{harborTask: {textReply(t, findings)}},
	)
	s, rec := serviceWith(t, g.policy(t, 4), script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{target(), allowBound()}, childStarted(childID), waiting(),
		committed(queued(ownID, question)),
		claimed(), []sqltest.Response{pathRows()}, childEnded(), committed(),
		claimed(), delivering(), released(),
	)...)
	events, err := answerWith(t.Context(), beginAnswer(t, s), g.started(map[string]string{"c1": harborTask}))
	if err != nil {
		t.Fatal(err)
	}
	if out := toolResults(events, "stop_subagent")["s1"]; out != `{"subagent_id":"`+childID+`","status":"stopped"}` {
		t.Errorf("stop output = %s, want the child stopped", out)
	}
	finishedAt := slices.IndexFunc(events, func(e chat.Event) bool { return e.Name == chat.EventSubagentFinished })
	stoppedAt := slices.IndexFunc(events, func(e chat.Event) bool {
		r, ok := e.Data.(chat.ToolResult)
		return ok && r.CallID == "s1"
	})
	if finishedAt < 0 || stoppedAt < finishedAt {
		t.Errorf("events = %v, want the child's subagent_finished before the stop's tool_result", names(events))
	}
	var finished []chat.SubagentFinished
	for _, e := range events {
		if d, ok := e.Data.(chat.SubagentFinished); ok {
			finished = append(finished, d)
		}
	}
	if len(finished) != 1 || finished[0] != (chat.SubagentFinished{Agent: childID, Status: chat.ChildStopped}) {
		t.Errorf("subagent_finished = %+v, want the child stopped, with no item", finished)
	}
	ended := callsTo(rec, "UPDATE chat_session SET status = CAST")
	if len(ended) != 1 || ended[0].Args[0] != "stopped" || ended[0].Args[1] != nil {
		t.Errorf("child ends = %+v, want the child stopped with no item", ended)
	}
	if got := callsTo(rec, "INSERT INTO analysis"); len(got) != 0 {
		t.Errorf("analysis inserts = %+v, want none", got)
	}
	main := g.requests(true)
	if got := results(main[len(main)-1]); len(got) != 1 || got[0].Status != "stopped" || got[0].ItemID != "" {
		t.Errorf("results = %+v, want the child's stopped result", got)
	}
}

func TestAnswer_StoppingASubAgentThatIsNotRunningOrRelayingToNoSubAgentIsAnErrorOutput(t *testing.T) {
	opts := agentPolicy(t, 4, toolReply(t,
		modelCall{ID: "s1", Name: "stop_subagent", Args: stopCall(childID)},
		modelCall{ID: "r1", Name: "relay_to_subagent", Args: relayCall(childC, tides)},
		modelCall{ID: "r2", Name: "relay_to_subagent", Args: relayCall("x", tides)},
	), textReply(t, "Nothing to do."))
	s, _ := serviceWith(t, opts, script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{pathRows(), childRun(chat.ChildFinished, previousID, false), pathRows(), none(), pathRows()},
		committed(queued(ownID, question)),
		claimed(), committed(), released(),
	)...)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	if out := toolResults(events, "stop_subagent")["s1"]; !strings.Contains(out, childID) || !strings.Contains(out, "finished, not running") {
		t.Errorf("stop output = %s, want an error naming the child and its status", out)
	}
	relays := toolResults(events, "relay_to_subagent")
	if !strings.Contains(relays["r1"], childC) || !strings.Contains(relays["r1"], "names no sub-agent") {
		t.Errorf("relay output = %s, want an error naming the unknown id", relays["r1"])
	}
	if !strings.Contains(relays["r2"], `\"x\"`) || !strings.Contains(relays["r2"], "names no sub-agent") {
		t.Errorf("relay output = %s, want an error naming the malformed id", relays["r2"])
	}
}

const (
	ownAskID   = "0190a5d1-7a2b-7c3d-8e4f-0000000000b7"
	childAskID = "0190a5d1-7a2b-7c3d-8e4f-0000000000b9"
	resultA    = "0190a5d1-7a2b-7c3d-8e4f-0000000000c3"
	resultB    = "0190a5d1-7a2b-7c3d-8e4f-0000000000c4"
)

var readArgs = `{"item_id":"` + itemA + `"}`

func meadowResult() string {
	return `{"subagent_id":"` + childB + `","target":"` + targetID + `","name":"meadow.md","status":"finished","item_id":"` + itemID + `","content":"` + findings + `"}`
}

func bothPending() sqltest.Response {
	return sqltest.Response{
		Columns: []string{"id", "call_id", "name", "arguments", "session_id", "context_id", "parent_call_id"},
		Rows: [][]driver.Value{
			{ownAskID, "m1", "read", readArgs, sessionID, contextID, nil},
			{childAskID, "k1", "read", readArgs, childID, targetID, "c1"},
		},
	}
}

func pausedChild(t *testing.T) []sqltest.Response {
	t.Helper()
	return []sqltest.Response{childRun(chat.ChildPaused, "", false), childRow(childID), turnRows(turnJSON(t, userItem(harborTask), callItem("k1", "read", readArgs)))}
}

func TestAnswer_AChildsAskPausesOnlyItWhileASiblingFinishesAndTheAnswerEndsListingEveryAsk(t *testing.T) {
	g := newAgents(
		[]aitest.Reply{
			toolReply(t,
				modelCall{ID: "c1", Name: "start_subagent", Args: subagentCall(targetID, harborTask, "harbor.md")},
				modelCall{ID: "c2", Name: "start_subagent", Args: subagentCall(targetID, meadowTask, "meadow.md")},
			),
			toolReply(t, modelCall{ID: "m1", Name: "read", Args: readArgs}),
		},
		map[string][]aitest.Reply{
			harborTask: {toolReply(t, modelCall{ID: "k1", Name: "read", Args: readArgs})},
			meadowTask: {textReply(t, findings)},
		},
	)
	s, rec := serviceWith(t, g.policy(t, 4), script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{target(), allowBound()}, childStarted(childID), waiting(),
		[]sqltest.Response{target(), allowBound()}, childStarted(childB), waiting(),
		committed(queued(ownID, question)),
		claimed(), []sqltest.Response{askReadInContext()}, stopped(),
		[]sqltest.Response{askRead()}, childCommitted(childID, true), pausedRun(),
		childCommitted(childB, false), analysisSaved("meadow.md"), childEnded(),
		[]sqltest.Response{affected(1)},
	)...)
	opens := g.openAfter(map[int]string{2: harborTask})
	starts := g.started(map[string]string{"c1": harborTask, "c2": meadowTask})
	events, err := answerWith(t.Context(), beginAnswer(t, s), func(e chat.Event) {
		starts(e)
		opens(e)
		if e.Name == chat.EventSubagentPaused {
			g.open(meadowTask)
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := agentEvents(events, childID); !reflect.DeepEqual(got, []string{chat.EventSubagentStarted, chat.EventToolCall, chat.EventTurnCommitted, chat.EventSubagentPaused}) {
		t.Fatalf("paused child's events = %v, want its start, its read's call, its turn, and its pause", got)
	}
	if got := agentEvents(events, childB); !reflect.DeepEqual(got, []string{chat.EventSubagentStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventSubagentFinished}) {
		t.Fatalf("sibling's events = %v, want it to run to its end", got)
	}
	last := events[len(events)-1]
	if last.Name != chat.EventInteractionRequired {
		t.Fatalf("events = %v, want interaction_required last", names(events))
	}
	required := last.Data.(chat.InteractionRequired).Interactions
	if len(required) != 2 || required[0].CallID != "m1" || required[1].CallID != "c1/k1" || required[1].Name != "read" || required[1].Arguments != readArgs {
		t.Fatalf("interactions = %+v, want the main agent's read, then the child's as c1/k1", required)
	}
	if required[0].Agent != nil || required[1].Agent == nil || *required[1].Agent != childID {
		t.Errorf("agents = %v, %v, want none for the main agent's read and the child's id for its own", required[0].Agent, required[1].Agent)
	}
	for _, e := range events {
		if d, ok := e.Data.(chat.SubagentPaused); ok && (d.Agent != childID || len(d.Interactions) != 1 || d.Interactions[0] != required[1]) {
			t.Errorf("subagent_paused = %+v, want the child and its ask as interaction_required lists it", d)
		}
	}
	paused := callsTo(rec, "UPDATE chat_session SET status = 'paused'")
	if len(paused) != 1 || paused[0].Args[0] != childID {
		t.Errorf("pauses = %+v, want the asking child paused", paused)
	}
	ended := callsTo(rec, "UPDATE chat_session SET status = CAST")
	if len(ended) != 1 || ended[0].Args[0] != "finished" || ended[0].Args[2] != childB {
		t.Errorf("child ends = %+v, want the sibling's alone", ended)
	}
	asked := callsTo(rec, "INSERT INTO chat_interaction")
	if len(asked) != 2 || asked[0].Args[1] != sessionID || asked[1].Args[1] != childID || asked[1].Args[3] != "k1" {
		t.Errorf("interactions stored = %+v, want the main agent's under its session and the child's under the child", asked)
	}
	held := callsTo(rec, "INSERT INTO chat_child_result")
	if len(held) != 1 || held[0].Args[1] != childB {
		t.Fatalf("held results = %+v, want the sibling's result held for the main agent", held)
	}
	var result subagentResult
	if err := json.Unmarshal([]byte(held[0].Args[2].(string)), &result); err != nil || result != (subagentResult{SubagentID: childB, Target: targetID, Name: "meadow.md", Status: "finished", ItemID: itemID, Content: findings}) {
		t.Errorf("held result = %s, want the sibling's finished result", held[0].Args[2])
	}
	if got := callsTo(rec, "DELETE FROM chat_child_result"); len(got) != 0 {
		t.Errorf("deliveries = %+v, want none: the result waits for the decisions", got)
	}
	if main := g.requests(true); len(main) != 2 {
		t.Errorf("main model calls = %d, want 2: the result waits for the decisions", len(main))
	}
}

func TestAnswer_DecisionsResumeThePausedChildAndTheMainAgentWhichTakesTheHeldResult(t *testing.T) {
	const (
		note  = "Not that file."
		later = "Read the second file first."
	)
	mainTurn := turnJSON(t, userItem(question),
		callItem("c1", "start_subagent", boundCall(targetID)), map[string]any{"type": "function_call_output", "call_id": "c1", "output": `{"status":"running"}`},
		callItem("m1", "read", readArgs))
	waitingMsg := queued(queuedID, later)
	g := newAgents(
		[]aitest.Reply{textReply(t, "Noted."), textReply(t, "Both are done.")},
		map[string][]aitest.Reply{harborTask: {textReply(t, findings)}},
	)
	g.after[1] = harborTask
	s, rec := serviceWith(t, g.policy(t, 4), script(
		[]sqltest.Response{affected(1), bothPending(), affected(1)},
		[]sqltest.Response{sessionRows(sessionID), turnRows(mainTurn), heldRows(held{id: childB, status: chat.ChildFinished, resultID: resultA, result: meadowResult()})},
		pausedChild(t),
		[]sqltest.Response{affected(1), affected(1), affected(1), affected(1), sessionRows(sessionID), affected(1), eventWritten(), eventWritten()},
		[]sqltest.Response{affected(1), targetedRows(childID, chat.ChildRunning, waitingMsg)},
		[]sqltest.Response{affected(1)},
		childCommitted(childID, false),
		[]sqltest.Response{affected(1), targetedRows(childID, chat.ChildRunning, waitingMsg), affected(1)},
		[]sqltest.Response{affected(1), affected(1), sessionRows(sessionID), affected(1), eventWritten()},
		[]sqltest.Response{affected(1), affected(1), childRow(childID), affected(1)}, analysisSaved("harbor.md"), childEnded(),
		claimed(), delivering(), released(),
	)...)
	a := resumeAnswer(t, s,
		chat.Decision{CallID: "m1", Decision: chat.DecisionDeny},
		chat.Decision{CallID: "c1/k1", Decision: chat.DecisionDeny, Note: note},
	)
	events, err := answerWith(web.WithRequestID(t.Context(), requestID), a, g.openAfter(map[int]string{1: harborTask}))
	if err != nil {
		t.Fatal(err)
	}
	if names(events)[len(events)-1] != chat.EventDone {
		t.Fatalf("events = %v, want done last", names(events))
	}
	want := []string{
		chat.EventSubagentStarted, chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventSubagentFinished,
	}
	if got := agentEvents(events, childID); !reflect.DeepEqual(got, want) {
		t.Fatalf("child's events = %v, want %v", got, want)
	}
	for _, e := range events {
		switch d := e.Data.(type) {
		case chat.SubagentStarted:
			if d != (chat.SubagentStarted{Agent: childID, CallID: "c1", Target: targetID, Name: "harbor.md"}) {
				t.Errorf("subagent_started = %+v, want the child resumed under its start call", d)
			}
		case chat.ToolResult:
			if d.Agent == childID && (d.CallID != "k1" || !strings.Contains(d.Output, note)) {
				t.Errorf("child's tool_result = %+v, want its read denied with the note", d)
			}
		}
	}
	if events[0].Name != chat.EventToolResult || events[1].Name != chat.EventTurnCommitted || agentOf(events[0]) != "" {
		t.Errorf("events = %v, want the main agent's decided turn first", names(events))
	}
	decided := callsTo(rec, "UPDATE chat_interaction")
	if len(decided) != 2 || decided[0].Args[6] != ownAskID || decided[0].Args[7] != sessionID ||
		decided[1].Args[0] != "deny" || decided[1].Args[1] != note || decided[1].Args[6] != childAskID || decided[1].Args[7] != childID {
		t.Fatalf("decisions = %+v, want the main agent's and the child's, in the main agent's decided turn", decided)
	}
	if got := callsTo(rec, "UPDATE chat_session SET status = 'running'"); len(got) != 1 || got[0].Args[0] != childID || got[0].Args[1] != sessionID {
		t.Errorf("continues = %+v, want the paused child running again", got)
	}
	child := g.requests(false)
	if len(child) != 1 || !reflect.DeepEqual(roles(child[0].Messages), []string{"system", "user", "assistant", "tool", "user"}) || child[0].Messages[4].Text != later {
		t.Fatalf("child's model calls = %+v, want its turns, its denied read, then the held message", child)
	}
	main := g.requests(true)
	if len(main) != 2 {
		t.Fatalf("main model calls = %d, want 2", len(main))
	}
	if got := results(main[0]); len(got) != 1 || got[0].SubagentID != childB || got[0].Status != "finished" {
		t.Errorf("first call's results = %+v, want the result held from the stop", got)
	}
	if got := results(main[1]); len(got) != 2 || got[1].SubagentID != childID || got[1].Status != "finished" || got[1].ItemID != itemID {
		t.Errorf("second call's results = %+v, want the resumed child's finished result", got)
	}
	kept := callsTo(rec, "INSERT INTO chat_child_result")
	if len(kept) != 1 || kept[0].Args[1] != childID {
		t.Fatalf("held results = %+v, want the resumed child's", kept)
	}
	delivered := callsTo(rec, "DELETE FROM chat_child_result")
	if len(delivered) != 2 || delivered[0].Args[0] != resultA || delivered[0].Args[1] != sessionID || delivered[1].Args[0] != kept[0].Args[0] {
		t.Errorf("deliveries = %+v, want the held result, then the resumed child's, each deleted with the turn taking it", delivered)
	}
	origin := callsTo(rec, "INSERT INTO analysis")
	if len(origin) != 1 || origin[0].Args[7] != harborTask {
		t.Errorf("origin inserts = %+v, want the run's instruction", origin)
	}
	var types []string
	for _, e := range outboxtest.Committed(t, rec) {
		types = append(types, e.Type)
	}
	wantTypes := []string{chat.ChatInteractionDecided.Type(), chat.ChatTurnCommitted.Type(), chat.ChatTurnCommitted.Type(), "mikoshi.item.created", "mikoshi.context.item.added", chat.ChatTurnCommitted.Type()}
	if !reflect.DeepEqual(types, wantTypes) {
		t.Errorf("events committed = %v, want %v", types, wantTypes)
	}
}

func TestAnswer_APausedChildAloneResumesWhileTheMainAgentWaitsForItsResult(t *testing.T) {
	const text = "Skip that file."
	mainTurn := turnJSON(t, userItem(question),
		callItem("c1", "start_subagent", boundCall(targetID)), map[string]any{"type": "function_call_output", "call_id": "c1", "output": `{"status":"running"}`})
	pending := chat.Interaction{ID: childAskID, CallID: "c1/k1", Name: "read", Arguments: readArgs}
	message := interrupting(queuedID, text)
	cases := map[string]struct {
		interrupt bool
		opening   []sqltest.Response
		take      []sqltest.Response
		commit    []sqltest.Response
	}{
		"decisions": {
			opening: []sqltest.Response{affected(1), childPending("c1", "k1", pending), affected(1)},
			take:    []sqltest.Response{affected(1), queuedRows()},
			commit:  []sqltest.Response{affected(1), childRow(childID), affected(1)},
		},
		"an interrupting message to the child": {
			interrupt: true,
			opening:   []sqltest.Response{affected(1), subagentStatus(chat.ChildPaused), childPending("c1", "k1", pending), affected(1), queuedRows(message)},
			take:      []sqltest.Response{affected(1), targetedRows(childID, chat.ChildRunning, message), affected(1)},
			commit:    []sqltest.Response{affected(1), affected(1), childRow(childID), affected(1)},
		},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			g := newAgents([]aitest.Reply{textReply(t, "It is done.")}, map[string][]aitest.Reply{harborTask: {textReply(t, findings)}})
			g.open(harborTask)
			s, rec := serviceWith(t, g.policy(t, 4), script(
				c.opening, read(mainTurn), pausedChild(t),
				[]sqltest.Response{affected(1), affected(1), affected(1), eventWritten()},
				[]sqltest.Response{affected(1)}, childCommitted(childID, false), c.take,
				c.commit, analysisSaved("harbor.md"), childEnded(),
				claimed(), delivering(), released(),
			)...)
			ctx := web.WithRequestID(t.Context(), requestID)
			var a *chat.Answer
			note := text
			if c.interrupt {
				var err error
				a, _, err = s.Begin(ctx, contextID, sessionID, chat.SendMessage{Text: text, Interrupt: true, To: childID})
				if err != nil || a == nil {
					t.Fatalf("Begin = %v, %v, want an answer", a, err)
				}
			} else {
				a = resumeAnswer(t, s, chat.Decision{CallID: "c1/k1", Decision: chat.DecisionDeny, Note: note})
			}
			events, err := answer(ctx, a)
			if err != nil {
				t.Fatal(err)
			}
			wantChild := []string{chat.EventSubagentStarted, chat.EventToolResult, chat.EventTurnCommitted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventSubagentFinished}
			if c.interrupt {
				wantChild = slices.Insert(wantChild, 3, chat.EventMessageStarted)
			}
			if got := agentEvents(events, childID); !reflect.DeepEqual(got, wantChild) {
				t.Fatalf("child's events = %v, want %v", got, wantChild)
			}
			mainEvents := slices.DeleteFunc(slices.Clone(events), func(e chat.Event) bool { return agentOf(e) != "" })
			if got := names(mainEvents); !reflect.DeepEqual(got, []string{chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}) {
				t.Errorf("main agent's events = %v, want one model call once the child's result came, then done", got)
			}
			decided := callsTo(rec, "UPDATE chat_interaction")
			if len(decided) != 1 || decided[0].Args[0] != "deny" || decided[0].Args[1] != note || decided[0].Args[7] != childID {
				t.Fatalf("decisions = %+v, want the child's read denied with the note", decided)
			}
			child := g.requests(false)
			want := []string{"system", "user", "assistant", "tool"}
			if c.interrupt {
				want = append(want, "user")
			}
			if len(child) != 1 || !reflect.DeepEqual(roles(child[0].Messages), want) || !strings.Contains(child[0].Messages[3].Text, note) {
				t.Fatalf("child's model calls = %+v, want its turns, its read denied with the note%s", child, map[bool]string{true: ", then the message"}[c.interrupt])
			}
			main := g.requests(true)
			if len(main) != 1 {
				t.Fatalf("main model calls = %d, want one, after the child's result", len(main))
			}
			if got := results(main[0]); len(got) != 1 || got[0].SubagentID != childID || got[0].Status != "finished" {
				t.Errorf("results = %+v, want the child's", got)
			}
			if got := callsTo(rec, appending); len(got) != 3 || got[0].Args[0] != childID || got[1].Args[0] != childID || got[2].Args[0] != sessionID {
				t.Errorf("appends = %+v, want the child's decided turn and answer, then the main agent's", got)
			}
			var types []string
			for _, e := range outboxtest.Committed(t, rec) {
				types = append(types, e.Type)
			}
			wantTypes := []string{chat.ChatInteractionDecided.Type(), "mikoshi.item.created", "mikoshi.context.item.added", chat.ChatTurnCommitted.Type()}
			if !reflect.DeepEqual(types, wantTypes) {
				t.Errorf("events committed = %v, want %v", types, wantTypes)
			}
		})
	}
}

func TestAnswer_ACutOffAnswersRunningChildIsMarkedStoppedByTheNextAnswerWhichDeliversItsResultFirst(t *testing.T) {
	g := newAgents(
		[]aitest.Reply{toolReply(t, modelCall{ID: "c1", Name: "start_subagent", Args: boundCall(targetID)}), textReply(t, "Waiting.")},
		map[string][]aitest.Reply{harborTask: {textReply(t, findings)}},
	)
	s, rec := serviceWith(t, g.policy(t, 4), script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{target(), allowBound()}, childStarted(childID), waiting(),
		committed(queued(ownID, question)),
		claimed(), committed(),
		[]sqltest.Response{affected(1)},
	)...)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	starts := g.started(map[string]string{"c1": harborTask})
	_, err := answerWith(ctx, beginAnswer(t, s), func(e chat.Event) {
		starts(e)
		if c, ok := e.Data.(chat.TurnCommitted); ok && c.Agent == "" && c.Call == 2 {
			cancel()
		}
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("Run = %v, want the cancellation", err)
	}
	if got := callsTo(rec, "UPDATE chat_session SET status"); len(got) != 0 {
		t.Fatalf("child updates = %+v, want none: the cut-off child is left running", got)
	}

	seen := new(requests)
	s, rec = serviceWith(t, recordingPolicy(t, 2, seen, textReply(t, "It was cut off.")), script(
		begun(),
		[]sqltest.Response{sessionRows(sessionID), turnRows(), heldRows(held{id: childID, status: chat.ChildRunning})},
		[]sqltest.Response{affected(1), affected(1)},
		claimed(queued(ownID, question)),
		delivering(queued(ownID, question)),
		released(),
	)...)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	if got := names(events); !reflect.DeepEqual(got, []string{chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}) {
		t.Fatalf("events = %v", got)
	}
	cut := callsTo(rec, "UPDATE chat_session SET status = 'stopped'")
	if len(cut) != 1 || cut[0].Args[0] != childID {
		t.Fatalf("cuts = %+v, want the running child stopped", cut)
	}
	kept := callsTo(rec, "INSERT INTO chat_child_result")
	if len(kept) != 1 || kept[0].Args[1] != childID {
		t.Fatalf("held results = %+v, want the stopped child's", kept)
	}
	var result subagentResult
	if err := json.Unmarshal([]byte(kept[0].Args[2].(string)), &result); err != nil || result.SubagentID != childID || result.Status != "stopped" ||
		result.Target != targetID || result.Name != "harbor.md" || !strings.Contains(result.Error, "cut off") {
		t.Errorf("held result = %s, want the child stopped, cut off", kept[0].Args[2])
	}
	calls := seen.Messages()
	if len(calls) != 1 || !reflect.DeepEqual(roles(calls[0]), []string{"system", "user", "user"}) || calls[0][1].Text != kept[0].Args[2] || calls[0][2].Text != question {
		t.Errorf("model calls = %v, want the stopped result ahead of the person's message", calls)
	}
	if got := callsTo(rec, "DELETE FROM chat_child_result"); len(got) != 1 || got[0].Args[0] != kept[0].Args[0] || got[0].Args[1] != sessionID {
		t.Errorf("deliveries = %+v, want the result deleted with the first turn", got)
	}
}

func heldResults(messages []aitest.ChatMessage) []subagentResult {
	return results(aitest.ChatRequest{Messages: messages})
}

func TestAnswer_AResultThatEndedUndeliveredWhenTheAnswerWasCutOffReachesTheNextAnswerOnce(t *testing.T) {
	g := newAgents(
		[]aitest.Reply{toolReply(t, modelCall{ID: "c1", Name: "start_subagent", Args: boundCall(targetID)}), textReply(t, "Waiting.")},
		map[string][]aitest.Reply{harborTask: {textReply(t, findings)}},
	)
	s, rec := serviceWith(t, g.policy(t, 4), script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{target(), allowBound()}, childStarted(childID), waiting(),
		committed(queued(ownID, question)),
		claimed(), committed(),
		childCommitted(childID, false), analysisSaved("harbor.md"), childEnded(),
		[]sqltest.Response{affected(1)},
	)...)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	opens := g.openAfter(map[int]string{2: harborTask})
	starts := g.started(map[string]string{"c1": harborTask})
	_, err := answerWith(ctx, beginAnswer(t, s), func(e chat.Event) {
		starts(e)
		opens(e)
		if e.Name == chat.EventSubagentFinished {
			cancel()
		}
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("Run = %v, want the cancellation", err)
	}
	kept := callsTo(rec, "INSERT INTO chat_child_result")
	if len(kept) != 1 || kept[0].Args[1] != childID {
		t.Fatalf("held results = %+v, want the finished child's result held as it ended", kept)
	}
	var result subagentResult
	if err := json.Unmarshal([]byte(kept[0].Args[2].(string)), &result); err != nil || result != (subagentResult{SubagentID: childID, Target: targetID, Name: "harbor.md", Status: "finished", ItemID: itemID, Content: findings}) {
		t.Errorf("held result = %s, want the child's finished result", kept[0].Args[2])
	}
	if got := callsTo(rec, "DELETE FROM chat_child_result"); len(got) != 0 {
		t.Errorf("deliveries = %+v, want none: no turn took the result before the cut", got)
	}
	for _, req := range g.requests(true) {
		if got := results(req); len(got) != 0 {
			t.Errorf("main model call's results = %+v, want none before the cut", got)
		}
	}

	seen := new(requests)
	s, rec = serviceWith(t, recordingPolicy(t, 2, seen, textReply(t, "It finished.")), script(
		begun(),
		[]sqltest.Response{sessionRows(sessionID), turnRows(), heldRows(held{id: childID, status: chat.ChildFinished, resultID: resultA, result: kept[0].Args[2].(string)})},
		claimed(queued(ownID, question)),
		delivering(queued(ownID, question)),
		released(),
	)...)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	if got := names(events); !reflect.DeepEqual(got, []string{chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}) {
		t.Fatalf("events = %v", got)
	}
	calls := seen.Messages()
	if len(calls) != 1 || !reflect.DeepEqual(roles(calls[0]), []string{"system", "user", "user"}) || calls[0][1].Text != kept[0].Args[2] || calls[0][2].Text != question {
		t.Errorf("model calls = %v, want the held result ahead of the person's message", calls)
	}
	if got := callsTo(rec, "UPDATE chat_session SET status = 'stopped'"); len(got) != 0 {
		t.Errorf("cuts = %+v, want none for a child that ended", got)
	}
	if got := callsTo(rec, "DELETE FROM chat_child_result"); len(got) != 1 || got[0].Args[0] != resultA || got[0].Args[1] != sessionID {
		t.Errorf("deliveries = %+v, want the held result deleted once, with the first turn", got)
	}
}

func TestAnswer_AFailedTakeAtASubAgentsFirstCallFailsItAndItsResultReachesTheMainAgent(t *testing.T) {
	g := newAgents(
		[]aitest.Reply{toolReply(t, modelCall{ID: "c1", Name: "start_subagent", Args: boundCall(targetID)}), textReply(t, "It failed.")},
		map[string][]aitest.Reply{harborTask: {textReply(t, findings)}},
	)
	failure := errors.New("the queue is unreachable")
	after := script(
		committed(queued(ownID, question)),
		claimed(), delivering(), released(),
	)
	s, rec := serviceWith(t, g.policy(t, 4), script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{target(), allowBound()}, childStarted(childID),
		[]sqltest.Response{{Err: failure}}, childEnded(),
		after,
	)...)
	events, err := answerWith(t.Context(), beginAnswer(t, s), drained(rec, "c1", len(after)))
	if err != nil {
		t.Fatal(err)
	}
	if out := toolOutput(t, events); out != (startOutput{SubagentID: childID, Target: targetID, Name: "harbor.md", Status: "running"}) {
		t.Errorf("output = %+v, want the child started and running", out)
	}
	want := []string{chat.EventSubagentStarted, chat.EventSubagentFinished}
	if got := agentEvents(events, childID); !reflect.DeepEqual(got, want) {
		t.Fatalf("child's events = %v, want %v", got, want)
	}
	for _, e := range events {
		if d, ok := e.Data.(chat.SubagentFinished); ok && d != (chat.SubagentFinished{Agent: childID, Status: chat.ChildFailed}) {
			t.Errorf("subagent_finished = %+v, want the child failed", d)
		}
	}
	if child := g.requests(false); len(child) != 0 {
		t.Errorf("child model calls = %d, want none: the failed take ends the sub-agent before its first call", len(child))
	}
	ended := callsTo(rec, "UPDATE chat_session SET status")
	if len(ended) != 1 || ended[0].Args[0] != "failed" || ended[0].Args[2] != childID {
		t.Fatalf("child ends = %+v, want the child failed", ended)
	}
	main := g.requests(true)
	if len(main) != 2 {
		t.Fatalf("main model calls = %d, want 2", len(main))
	}
	if got := results(main[1]); len(got) != 1 || got[0].SubagentID != childID || got[0].Status != "failed" || !strings.Contains(got[0].Error, failure.Error()) {
		t.Errorf("results = %+v, want the child's failed result carrying the store's error", got)
	}
}

func TestAnswer_AMessageQueuedForASubAgentBeforeItsFirstCallIsTakenAtThatCall(t *testing.T) {
	const early = "Start with the lighthouse."
	message := queued(queuedID, early)
	g := newAgents(
		[]aitest.Reply{toolReply(t, modelCall{ID: "c1", Name: "start_subagent", Args: boundCall(targetID)}), textReply(t, "Waiting."), textReply(t, "Done.")},
		map[string][]aitest.Reply{harborTask: {textReply(t, findings)}},
	)
	after := script(
		committed(queued(ownID, question)),
		claimed(), committed(),
		[]sqltest.Response{affected(1), affected(1), childRow(childID), affected(1)},
		analysisSaved("harbor.md"), childEnded(),
		claimed(), delivering(), released(),
	)
	s, rec := serviceWith(t, g.policy(t, 4), script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{target(), allowBound()}, childStarted(childID),
		[]sqltest.Response{affected(1), targetedRows(childID, chat.ChildRunning, message), affected(1)},
		after,
	)...)
	events, err := answerWith(t.Context(), beginAnswer(t, s), every(drained(rec, "c1", len(after)), g.openAfter(map[int]string{2: harborTask})))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventSubagentStarted, chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventSubagentFinished}
	if got := agentEvents(events, childID); !reflect.DeepEqual(got, want) {
		t.Fatalf("child's events = %v, want %v", got, want)
	}
	if !slices.ContainsFunc(events, func(e chat.Event) bool {
		d, ok := e.Data.(chat.MessageStarted)
		return ok && d == chat.MessageStarted{ID: queuedID, Text: early, Agent: childID}
	}) {
		t.Errorf("events = %v, want the message started by the sub-agent", names(events))
	}
	child := g.requests(false)
	if len(child) != 1 || !reflect.DeepEqual(roles(child[0].Messages), []string{"system", "user", "user"}) || child[0].Messages[1].Text != harborTask || child[0].Messages[2].Text != early {
		t.Fatalf("child's model calls = %+v, want its first to take the instruction, then the message", child)
	}
	for _, req := range g.requests(true) {
		for _, m := range req.Messages {
			if m.Text == early {
				t.Error("the main agent took the sub-agent's message")
			}
		}
	}
	if got := callsTo(rec, "DELETE FROM chat_queued_message"); len(got) != 2 || got[1].Args[1] != queuedID {
		t.Errorf("dequeues = %+v, want the message dequeued with the sub-agent's first turn", got)
	}
}

func TestAnswer_TwoResultsOfOneSubAgentHeldAcrossAStopAreBothDeliveredByTheNextAnswer(t *testing.T) {
	const south = "The harbor lies south [h1]."
	var (
		mu            sync.Mutex
		mainN, childN int
		mainSeen      []aitest.ChatRequest
		idle          = make(chan struct{})
		arrived       = []chan struct{}{make(chan struct{}), make(chan struct{})}
		ended         = make(chan struct{})
		second        = make(chan struct{})
		endedOnce     sync.Once
	)
	start := toolReply(t, modelCall{ID: "c1", Name: "start_subagent", Args: boundCall(targetID)})
	relayAndAsk := toolReply(t, modelCall{ID: "r1", Name: "relay_to_subagent", Args: relayCall(childID, tides)}, modelCall{ID: "m1", Name: "read", Args: readArgs})
	answers := []aitest.Reply{textReply(t, findings), textReply(t, south)}
	route := func(ctx context.Context, req aitest.ChatRequest) aitest.Reply {
		mu.Lock()
		if isMain(req) {
			n := mainN
			mainN++
			mainSeen = append(mainSeen, req)
			mu.Unlock()
			if n == 0 {
				return start
			}
			close(idle)
			select {
			case <-ended:
			case <-ctx.Done():
			}
			return relayAndAsk
		}
		n := childN
		childN++
		mu.Unlock()
		close(arrived[n])
		gate := idle
		if n > 0 {
			gate = second
		}
		select {
		case <-gate:
		case <-ctx.Done():
		}
		return answers[min(n, 1)]
	}
	s, rec := serviceWith(t, endpointPolicy(t, 4, aitest.Serve(t, aitest.Routes{ChatCompletions: route})), script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{target(), allowBound()}, childStarted(childID), waiting(),
		committed(queued(ownID, question)),
		claimed(),
		childCommitted(childID, false), analysisSaved("harbor.md"), childEnded(),
		[]sqltest.Response{pathRows(), childRun(chat.ChildFinished, itemID, false)}, childTurns(t),
		[]sqltest.Response{allowBound(), affected(1)}, waiting(),
		[]sqltest.Response{askReadInContext()},
		stopped(),
		childCommitted(childID, false), analysisSaved("harbor.md"), childEnded(),
		[]sqltest.Response{affected(1)},
	)...)
	events, err := answerWith(t.Context(), beginAnswer(t, s), func(e chat.Event) {
		switch d := e.Data.(type) {
		case chat.ToolResult:
			if d.CallID == "c1" {
				<-arrived[0]
			}
			if d.CallID == "r1" {
				<-arrived[1]
			}
		case chat.SubagentFinished:
			endedOnce.Do(func() { close(ended) })
		case chat.TurnCommitted:
			if d.Agent == "" && d.Call == 2 {
				close(second)
			}
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	last := events[len(events)-1]
	if last.Name != chat.EventInteractionRequired {
		t.Fatalf("events = %v, want interaction_required last", names(events))
	}
	if got := last.Data.(chat.InteractionRequired).Interactions; len(got) != 1 || got[0].CallID != "m1" {
		t.Fatalf("interactions = %+v, want the main agent's read", got)
	}
	if got := agentEvents(events, childID); len(slices.DeleteFunc(got, func(n string) bool { return n != chat.EventSubagentFinished })) != 2 {
		t.Fatalf("child's events = %v, want it to finish twice", agentEvents(events, childID))
	}
	kept := callsTo(rec, "INSERT INTO chat_child_result")
	if len(kept) != 2 || kept[0].Args[1] != childID || kept[1].Args[1] != childID || kept[0].Args[0] == kept[1].Args[0] {
		t.Fatalf("held results = %+v, want each of the child's two runs' results held apart", kept)
	}
	var first, then subagentResult
	if err := json.Unmarshal([]byte(kept[0].Args[2].(string)), &first); err != nil || first.Content != findings {
		t.Errorf("first held result = %s, want the first run's", kept[0].Args[2])
	}
	if err := json.Unmarshal([]byte(kept[1].Args[2].(string)), &then); err != nil || then.Content != south {
		t.Errorf("second held result = %s, want the resumed run's", kept[1].Args[2])
	}
	if got := callsTo(rec, "DELETE FROM chat_child_result"); len(got) != 0 {
		t.Errorf("deliveries = %+v, want none: both results wait for the decision", got)
	}
	mu.Lock()
	for _, req := range mainSeen {
		if got := results(req); len(got) != 0 {
			t.Errorf("main model call's results = %+v, want none before the stop", got)
		}
	}
	mu.Unlock()

	var turns []string
	for _, c := range callsTo(rec, appending) {
		if c.Args[0] == sessionID {
			turns = append(turns, c.Args[1].(string))
		}
	}
	ask := callsTo(rec, "INSERT INTO chat_interaction")[0].Args
	pending := chat.Interaction{ID: ask[0].(string), CallID: ask[3].(string), Name: ask[4].(string), Arguments: ask[5].(string)}
	seen := new(requests)
	s, rec = serviceWith(t, recordingPolicy(t, 2, seen, textReply(t, "Both are in.")), script(
		opened(pending),
		[]sqltest.Response{sessionRows(sessionID), turnRows(turns...), heldRows(
			held{id: childID, status: chat.ChildFinished, resultID: resultA, result: kept[0].Args[2].(string)},
			held{id: childID, status: chat.ChildFinished, resultID: resultB, result: kept[1].Args[2].(string)},
		)},
		[]sqltest.Response{affected(1), affected(1), sessionRows(sessionID), affected(1), eventWritten(), eventWritten()},
		claimed(), delivering(), released(),
	)...)
	resumed, err := answer(web.WithRequestID(t.Context(), requestID), resumeAnswer(t, s, chat.Decision{CallID: "m1", Decision: chat.DecisionDeny}))
	if err != nil {
		t.Fatal(err)
	}
	if names(resumed)[len(resumed)-1] != chat.EventDone {
		t.Fatalf("events = %v, want done last", names(resumed))
	}
	calls := seen.Messages()
	if len(calls) != 1 {
		t.Fatalf("model calls = %d, want 1", len(calls))
	}
	if got := heldResults(calls[0]); len(got) != 2 || got[0].Content != findings || got[1].Content != south {
		t.Errorf("results = %+v, want both of the child's results, in the order its runs ended", got)
	}
	if got := callsTo(rec, "DELETE FROM chat_child_result"); len(got) != 1 || len(got[0].Args) != 3 || got[0].Args[0] != resultA || got[0].Args[1] != resultB || got[0].Args[2] != sessionID {
		t.Errorf("deliveries = %+v, want both results deleted once, with the turn taking them", got)
	}
}

const (
	childBAskID = "0190a5d1-7a2b-7c3d-8e4f-0000000000ba"
	decisionID  = "0190a5d1-7a2b-7c3d-8e4f-0000000000bb"
)

func childRunOf(status chat.ChildStatus, callID, name, instruction string) sqltest.Response {
	return sqltest.Response{
		Columns: []string{"status", "call_id", "target", "name", "instruction", "item_id", "decision_id", "decided_at", "request_id"},
		Rows:    [][]driver.Value{{string(status), callID, targetID, name, instruction, nil, nil, nil, nil}},
	}
}

func pausedMeadow(t *testing.T) []sqltest.Response {
	t.Helper()
	return []sqltest.Response{childRunOf(chat.ChildPaused, "c2", "meadow.md", meadowTask), childRow(childB), turnRows(turnJSON(t, userItem(meadowTask), callItem("k2", "read", readArgs)))}
}

type asking struct {
	id, call, session, context string
	parent                     driver.Value
	decision                   string
}

func asks(rows ...asking) sqltest.Response {
	r := sqltest.Response{Columns: []string{"id", "call_id", "name", "arguments", "decision", "session_id", "context_id", "parent_call_id"}}
	for _, a := range rows {
		r.Rows = append(r.Rows, []driver.Value{a.id, a.call, "read", readArgs, a.decision, a.session, a.context, a.parent})
	}
	return r
}

var (
	ownAsk    = asking{id: ownAskID, call: "m1", session: sessionID, context: contextID}
	harborAsk = asking{id: childAskID, call: "k1", session: childID, context: targetID, parent: "c1"}
	meadowAsk = asking{id: childBAskID, call: "k2", session: childB, context: targetID, parent: "c2"}
)

func decidedRows(call, decision, note string) sqltest.Response {
	return sqltest.Response{Columns: []string{"call_id", "decision", "note"}, Rows: [][]driver.Value{{call, decision, note}}}
}

func startedTwice(t *testing.T) string {
	t.Helper()
	return turnJSON(t, userItem(question),
		callItem("c1", "start_subagent", boundCall(targetID)), map[string]any{"type": "function_call_output", "call_id": "c1", "output": `{"status":"running"}`},
		callItem("c2", "start_subagent", subagentCall(targetID, meadowTask, "meadow.md")), map[string]any{"type": "function_call_output", "call_id": "c2", "output": `{"status":"running"}`})
}

func eventAt(events []chat.Event, match func(chat.Event) bool) int {
	return slices.IndexFunc(events, match)
}

func TestAnswer_APausedSubAgentFreesItsSlotAndTheRefusalNamesOnlyTheRunningOnes(t *testing.T) {
	g := newAgents(
		[]aitest.Reply{
			toolReply(t, modelCall{ID: "c1", Name: "start_subagent", Args: boundCall(targetID)}),
			toolReply(t,
				modelCall{ID: "c2", Name: "start_subagent", Args: subagentCall(targetID, meadowTask, "meadow.md")},
				modelCall{ID: "c3", Name: "start_subagent", Args: subagentCall(targetID, "Summarize the river.", "river.md")},
			),
			textReply(t, "Waiting."), textReply(t, "The meadow is done."),
		},
		map[string][]aitest.Reply{
			harborTask: {toolReply(t, modelCall{ID: "k1", Name: "read", Args: readArgs})},
			meadowTask: {textReply(t, findings)},
		},
	)
	g.openAt[2] = harborTask
	g.after[2] = "paused"
	opts := g.policy(t, 6)
	opts.MaxSubagents = 1
	s, rec := serviceWith(t, opts, script(
		begun(), read(), claimed(queued(ownID, question)),
		[]sqltest.Response{target(), allowBound()}, childStarted(childID), waiting(),
		committed(queued(ownID, question)),
		claimed(),
		[]sqltest.Response{askRead()}, childCommitted(childID, true), pausedRun(),
		[]sqltest.Response{target(), allowBound()}, childStarted(childB), waiting(),
		[]sqltest.Response{target(), allowBound()},
		committed(),
		claimed(), committed(),
		childCommitted(childB, false), analysisSaved("meadow.md"), childEnded(),
		claimed(), delivering(),
		[]sqltest.Response{affected(1)},
	)...)
	opens := g.openAfter(map[int]string{3: meadowTask})
	starts := g.started(map[string]string{"c1": harborTask, "c2": meadowTask})
	events, err := answerWith(t.Context(), beginAnswer(t, s), func(e chat.Event) {
		starts(e)
		opens(e)
		if e.Name == chat.EventSubagentPaused {
			g.arrive("paused")
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	outs := startOutputs(t, events)
	if outs["c2"] != (startOutput{SubagentID: childB, Target: targetID, Name: "meadow.md", Status: "running"}) {
		t.Errorf("second start = %+v, want the meadow running: the paused harbor holds no slot", outs["c2"])
	}
	if refused := outs["c3"].Error; !strings.Contains(refused, "at most 1") || !strings.Contains(refused, "1 are running: "+childB) || strings.Contains(refused, childID) {
		t.Errorf("third start = %+v, want a refusal naming the limit and the running meadow alone, not the paused harbor", outs["c3"])
	}
	last := events[len(events)-1]
	if last.Name != chat.EventInteractionRequired {
		t.Fatalf("events = %v, want interaction_required last", names(events))
	}
	if got := last.Data.(chat.InteractionRequired).Interactions; len(got) != 1 || got[0].CallID != "c1/k1" {
		t.Errorf("interactions = %+v, want the paused harbor's read", got)
	}
	if got := callsTo(rec, "INSERT INTO chat_session"); len(got) != 2 {
		t.Errorf("child inserts = %d, want 2: the harbor and the meadow", len(got))
	}
}

func TestAnswer_DecisionsResumePausedSubAgentsUpToTheFreeSlotsAndTheRestWaitUnasked(t *testing.T) {
	const note = "Not that file."
	mainTurn := turnJSON(t, userItem(question),
		callItem("c1", "start_subagent", boundCall(targetID)), map[string]any{"type": "function_call_output", "call_id": "c1", "output": `{"status":"running"}`},
		callItem("c2", "start_subagent", subagentCall(targetID, meadowTask, "meadow.md")), map[string]any{"type": "function_call_output", "call_id": "c2", "output": `{"status":"running"}`},
		callItem("m1", "read", readArgs))
	g := newAgents(
		[]aitest.Reply{toolReply(t, modelCall{ID: "m2", Name: "read", Args: readArgs})},
		map[string][]aitest.Reply{harborTask: {textReply(t, findings)}, meadowTask: {textReply(t, findings)}},
	)
	g.after[1] = harborTask
	opts := g.policy(t, 4)
	opts.MaxSubagents = 1
	s, rec := serviceWith(t, opts, script(
		[]sqltest.Response{affected(1), asks(ownAsk, harborAsk, meadowAsk), turnRows(turnJSON(t, callItem("k2", "read", readArgs))), affected(1)},
		read(mainTurn), pausedChild(t), pausedMeadow(t),
		[]sqltest.Response{affected(1), affected(1), affected(1), affected(1), affected(1), affected(1), sessionRows(sessionID), affected(1), eventWritten(), eventWritten()},
		[]sqltest.Response{affected(1), queuedRows()},
		[]sqltest.Response{affected(1)},
		childCommitted(childID, false), []sqltest.Response{affected(1), queuedRows()},
		[]sqltest.Response{askReadInContext()}, stopped(),
		childCommitted(childID, false), analysisSaved("harbor.md"), childEnded(),
		[]sqltest.Response{affected(1)},
	)...)
	a := resumeAnswer(t, s,
		chat.Decision{CallID: "m1", Decision: chat.DecisionDeny},
		chat.Decision{CallID: "c1/k1", Decision: chat.DecisionDeny, Note: note},
		chat.Decision{CallID: "c2/k2", Decision: chat.DecisionApprove},
	)
	events, err := answerWith(web.WithRequestID(t.Context(), requestID), a, g.openAfter(map[int]string{1: harborTask}))
	if err != nil {
		t.Fatal(err)
	}
	last := events[len(events)-1]
	if last.Name != chat.EventInteractionRequired {
		t.Fatalf("events = %v, want interaction_required last", names(events))
	}
	if got := last.Data.(chat.InteractionRequired).Interactions; len(got) != 1 || got[0].CallID != "m2" {
		t.Errorf("interactions = %+v, want the main agent's new ask alone, the waiting meadow not asked again", got)
	}
	var started []string
	for _, e := range events {
		if d, ok := e.Data.(chat.SubagentStarted); ok {
			started = append(started, d.Agent)
		}
	}
	if !reflect.DeepEqual(started, []string{childID}) {
		t.Errorf("sub-agents started = %v, want the harbor alone, the oldest, in the one free slot", started)
	}
	deferred := callsTo(rec, "UPDATE chat_session SET decision_id")
	if len(deferred) != 2 || deferred[0].Args[1] != childID || deferred[1].Args[1] != childB || deferred[0].Args[2] != sessionID ||
		deferred[0].Args[0] != deferred[1].Args[0] {
		t.Fatalf("decided children = %+v, want both recorded as decided by the one response", deferred)
	}
	if got := callsTo(rec, "UPDATE chat_session SET status = 'running'"); len(got) != 1 || got[0].Args[0] != childID {
		t.Errorf("continues = %+v, want the harbor alone running again", got)
	}
	if got := callsTo(rec, "UPDATE chat_session SET status = CAST"); len(got) != 1 || got[0].Args[0] != "finished" || got[0].Args[2] != childID {
		t.Errorf("child ends = %+v, want the harbor's alone: no sub-agent fails for want of a slot", got)
	}
	if got := g.requests(false); len(got) != 1 || got[0].Messages[1].Text != harborTask {
		t.Errorf("child model calls = %d, want the harbor's alone", len(got))
	}
}

func TestAnswer_TheNextAnswerResumesASubAgentWaitingWithItsDecisionsForASlot(t *testing.T) {
	const note = "Not that file."
	g := newAgents(
		[]aitest.Reply{textReply(t, "Waiting."), textReply(t, "Done.")},
		map[string][]aitest.Reply{harborTask: {textReply(t, findings)}},
	)
	g.after[1] = harborTask
	opts := g.policy(t, 4)
	opts.MaxSubagents = 1
	s, rec := serviceWith(t, opts, script(
		begun(),
		[]sqltest.Response{sessionRows(sessionID), turnRows(), heldRows(held{id: childID, status: chat.ChildPaused, decision: decisionID})},
		[]sqltest.Response{decidedRows("k1", "deny", note)}, pausedChild(t),
		claimed(queued(ownID, question)),
		[]sqltest.Response{affected(1)},
		childCommitted(childID, false), []sqltest.Response{affected(1), queuedRows()},
		committed(queued(ownID, question)),
		childCommitted(childID, false), analysisSaved("harbor.md"), childEnded(),
		claimed(), delivering(), released(),
	)...)
	events, err := answerWith(t.Context(), beginAnswer(t, s), g.openAfter(map[int]string{1: harborTask}))
	if err != nil {
		t.Fatal(err)
	}
	if names(events)[len(events)-1] != chat.EventDone {
		t.Fatalf("events = %v, want done last", names(events))
	}
	read := callsTo(rec, "SELECT call_id, decision, note")
	if len(read) != 1 || read[0].Args[0] != childID || read[0].Args[1] != decisionID {
		t.Fatalf("decisions read = %+v, want the waiting child's, by the response that decided them", read)
	}
	if got := callsTo(rec, "UPDATE chat_session SET status = 'running'"); len(got) != 1 || got[0].Args[0] != childID {
		t.Errorf("continues = %+v, want the waiting child running again", got)
	}
	started := eventAt(events, func(e chat.Event) bool { return e.Name == chat.EventSubagentStarted })
	first := eventAt(events, func(e chat.Event) bool { return e.Name == chat.EventTurnCommitted && agentOf(e) == "" })
	if started < 0 || started > first || events[started].Data != (chat.SubagentStarted{Agent: childID, CallID: "c1", Target: targetID, Name: "harbor.md"}) {
		t.Errorf("events = %v, want the child resumed under its start call before the main agent's first turn", names(events))
	}
	child := g.requests(false)
	if len(child) != 1 || !reflect.DeepEqual(roles(child[0].Messages), []string{"system", "user", "assistant", "tool"}) || !strings.Contains(child[0].Messages[3].Text, note) {
		t.Fatalf("child's model calls = %+v, want its turns and its read denied with the recorded note", child)
	}
	main := g.requests(true)
	if len(main) != 2 {
		t.Fatalf("main model calls = %d, want 2", len(main))
	}
	if got := results(main[1]); len(got) != 1 || got[0].SubagentID != childID || got[0].Status != "finished" {
		t.Errorf("second call's results = %+v, want the resumed child's", got)
	}
}

func TestAnswer_ASubAgentWaitingForASlotResumesWithinTheAnswerOnceARunningOneEnds(t *testing.T) {
	g := newAgents(
		[]aitest.Reply{textReply(t, "One is done."), textReply(t, "Both are done.")},
		map[string][]aitest.Reply{harborTask: {textReply(t, findings)}, meadowTask: {textReply(t, findings)}},
	)
	g.open(harborTask)
	g.after[1] = meadowTask
	opts := g.policy(t, 4)
	opts.MaxSubagents = 1
	s, rec := serviceWith(t, opts, script(
		[]sqltest.Response{affected(1), asks(harborAsk, meadowAsk), affected(1)},
		read(startedTwice(t)), pausedChild(t), pausedMeadow(t),
		[]sqltest.Response{affected(1), affected(1), affected(1), affected(1), affected(1), eventWritten()},
		[]sqltest.Response{affected(1)},
		childCommitted(childID, false), []sqltest.Response{affected(1), queuedRows()},
		childCommitted(childID, false), analysisSaved("harbor.md"), childEnded(),
		claimed(),
		[]sqltest.Response{affected(1)},
		childCommitted(childB, false), []sqltest.Response{affected(1), queuedRows()},
		delivering(),
		childCommitted(childB, false), analysisSaved("meadow.md"), childEnded(),
		claimed(), delivering(), released(),
	)...)
	a := resumeAnswer(t, s,
		chat.Decision{CallID: "c1/k1", Decision: chat.DecisionDeny},
		chat.Decision{CallID: "c2/k2", Decision: chat.DecisionDeny},
	)
	events, err := answerWith(web.WithRequestID(t.Context(), requestID), a, g.openAfter(map[int]string{1: meadowTask}))
	if err != nil {
		t.Fatal(err)
	}
	if names(events)[len(events)-1] != chat.EventDone {
		t.Fatalf("events = %v, want done last", names(events))
	}
	continued := callsTo(rec, "UPDATE chat_session SET status = 'running'")
	if len(continued) != 2 || continued[0].Args[0] != childID || continued[1].Args[0] != childB {
		t.Fatalf("continues = %+v, want the harbor, then the meadow once the harbor's slot freed", continued)
	}
	harborDone := eventAt(events, func(e chat.Event) bool { return e.Name == chat.EventSubagentFinished && agentOf(e) == childID })
	meadowStarted := eventAt(events, func(e chat.Event) bool { return e.Name == chat.EventSubagentStarted && agentOf(e) == childB })
	first := eventAt(events, func(e chat.Event) bool { return e.Name == chat.EventTurnCommitted && agentOf(e) == "" })
	if harborDone < 0 || meadowStarted < harborDone || first < meadowStarted {
		t.Errorf("events = %v, want the meadow started after the harbor finished and before the main agent's first turn", names(events))
	}
	main := g.requests(true)
	if len(main) != 2 {
		t.Fatalf("main model calls = %d, want 2", len(main))
	}
	if got := results(main[0]); len(got) != 1 || got[0].SubagentID != childID {
		t.Errorf("first call's results = %+v, want the harbor's", got)
	}
	if got := results(main[1]); len(got) != 2 || got[1].SubagentID != childB || got[1].Status != "finished" {
		t.Errorf("second call's results = %+v, want the meadow's after the harbor's", got)
	}
	if got := callsTo(rec, "INSERT INTO analysis"); len(got) != 2 {
		t.Errorf("analysis inserts = %d, want one per sub-agent", len(got))
	}
}

func TestService_ADecidedCallWaitingForASlotIsListedWithItsDecisionAndNeverAskedAgain(t *testing.T) {
	waits := meadowAsk
	waits.decision = chat.DecisionApprove
	s, _ := service(t, sessionRows(sessionID), turnRows(), queuedRows(), asks(harborAsk, waits), childList())
	got, err := s.Find(t.Context(), contextID, sessionID)
	if err != nil {
		t.Fatal(err)
	}
	want := []chat.Interaction{
		{ID: childAskID, CallID: "c1/k1", Agent: new(childID), Name: "read", Arguments: readArgs},
		{ID: childBAskID, CallID: "c2/k2", Agent: new(childB), Name: "read", Arguments: readArgs, Decision: chat.DecisionApprove},
	}
	if !reflect.DeepEqual(got.Pending, want) {
		t.Errorf("pending = %+v, want the undecided call, then the decided one waiting for a slot with its decision", got.Pending)
	}
	s, rec := serviceWith(t, agentPolicy(t, 1, textReply(t, "never")), affected(1), asks(waits))
	if a, err := s.Resume(t.Context(), contextID, sessionID, chat.Decisions{Decisions: []chat.Decision{{CallID: "c2/k2", Decision: chat.DecisionApprove}}}); !errors.Is(err, chat.ErrNothingPending) || a != nil {
		t.Errorf("Resume of a call waiting for a slot = %v, %v, want ErrNothingPending", a, err)
	}
	sameOps(t, rec, sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpRollback)
}
