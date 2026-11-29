package chat_test

import (
	"database/sql/driver"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat/internal/chattest"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/internal/outboxtest"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const findings = "The harbor lies north [h1]."

func boundCall(target string) string {
	return `{"target":"` + target + `","instruction":"Summarize the harbor.","name":"harbor.md"}`
}

func contextOf(id, parent, name, kind string) sqltest.Response {
	var parentID driver.Value
	if parent != "" {
		parentID = parent
	}
	return sqltest.Response{
		Columns: []string{"id", "parent_id", "name", "kind", "filter", "created_at"},
		Rows:    [][]driver.Value{{id, parentID, name, kind, nil, chattest.Stamp}},
	}
}

func target() sqltest.Response {
	return contextOf(chattest.TargetID, contexts.Root, "harbor", "explicit")
}

func childRows() sqltest.Response {
	return sqltest.Response{Columns: chattest.SessionColumns, Rows: [][]driver.Value{{chattest.ChildID, chattest.TargetID, false, chattest.Stamp, chattest.Stamp}}}
}

func childPending(parentCall, call string, p chat.Interaction) sqltest.Response {
	return sqltest.Response{
		Columns: []string{"id", "call_id", "name", "arguments", "session_id", "context_id", "parent_call_id"},
		Rows:    [][]driver.Value{{p.ID, call, p.Name, p.Arguments, chattest.ChildID, chattest.TargetID, parentCall}},
	}
}

func allowBound() sqltest.Response {
	return chattest.PathRows(
		chattest.StepRule{Context: chattest.ContextID, ID: chattest.RuleA, Tool: "bound_analysis", Argument: "target", Values: `["` + chattest.TargetID + `"]`, Effect: agent.Allow},
		chattest.StepRule{Context: contexts.Root, Depth: 1},
	)
}

func callTurn(seq int) sqltest.Response {
	return sqltest.Response{Columns: []string{"seq"}, Rows: [][]driver.Value{{int64(seq)}}}
}

func childStarted() []sqltest.Response {
	return []sqltest.Response{callTurn(1), none(), childRows(), childRows(), chattest.TurnRows()}
}

func childCommitted(pending bool) []sqltest.Response {
	out := []sqltest.Response{chattest.Affected(1), childRows(), chattest.Affected(1)}
	if pending {
		out = append(out, chattest.Affected(1))
	}
	return out
}

func analysisSaved() []sqltest.Response {
	return []sqltest.Response{target(), availableBlob(), analysisRow("harbor.md", len(findings)), chattest.Affected(1), chattest.EventWritten(), chattest.Affected(1), chattest.EventWritten()}
}

type boundOutput struct {
	ItemID  string `json:"item_id"`
	Content string `json:"content"`
	Error   string `json:"error"`
}

func toolOutput(t *testing.T, events []chat.Event) boundOutput {
	t.Helper()
	for _, e := range events {
		if r, ok := e.Data.(chat.ToolResult); ok && r.Name == "bound_analysis" {
			var out boundOutput
			if err := json.Unmarshal([]byte(r.Output), &out); err != nil {
				t.Fatalf("bound_analysis output %s: %v", r.Output, err)
			}
			return out
		}
	}
	t.Fatalf("events = %v, want a bound_analysis tool_result", chattest.Names(events))
	return boundOutput{}
}

func wantBoundOrigin(t *testing.T, rec *sqltest.Recorder, approved bool) {
	t.Helper()
	origin := chattest.CallsTo(rec, "INSERT INTO analysis")
	if len(origin) != 1 {
		t.Fatalf("origin inserts = %+v, want one", origin)
	}
	a := origin[0].Args
	if a[1] != chattest.ContextID || a[2] != chattest.SessionID || a[3] != nil || a[4] != "served" || a[5] != "Answer from the context." ||
		a[6] != nil || a[7] != "Summarize the harbor." || a[8] != nil || a[10] != chattest.TargetID {
		t.Errorf("origin insert args = %v, want the source context, the parent session, no turn, the served model, the system prompt, the instruction, no schema, and the target", a)
	}
	if !approved {
		if a[11] != nil || a[12] != nil || a[13] != nil {
			t.Errorf("approval args = %v, want none for a call a rule allowed", a[11:])
		}
		return
	}
	decision, _ := a[11].(string)
	if _, err := uuid.Parse(decision); err != nil || a[13] != chattest.RequestID {
		t.Errorf("approval args = %v, want the decision's id and the request's id", a[11:])
	}
	if at, ok := a[12].(time.Time); !ok || at.IsZero() {
		t.Errorf("decided at = %v, want the decision's time", a[12])
	}
	place := chattest.CallsTo(rec, "INSERT INTO context_item")
	if len(place) != 1 || place[0].Args[0] != chattest.TargetID {
		t.Errorf("reference inserts = %+v, want the analysis placed in the target", place)
	}
}

func TestTools_BoundAnalysisNormalizesItsTargetToAnID(t *testing.T) {
	s, rec := chattest.Service(t, target())
	tool := tools(t, s)["bound_analysis"]
	if tool.Key != "target" {
		t.Errorf("bound_analysis key = %q, want target", tool.Key)
	}
	got, err := tool.Normalize(t.Context(), []byte(boundCall(chattest.TargetID)))
	if err != nil || string(got) != boundCall(chattest.TargetID) {
		t.Errorf("Normalize = %s, %v, want the arguments as they are", got, err)
	}
	if read := rec.Calls()[0]; read.Args[0] != chattest.TargetID {
		t.Errorf("read = %+v, want the target read by id", read)
	}

	s, rec = chattest.Service(t, contextOf(contexts.Root, "", "root", "explicit"), contextOf(parentID, contexts.Root, "projects", "explicit"), target())
	got, err = tools(t, s)["bound_analysis"].Normalize(t.Context(), []byte(boundCall("/projects/harbor")))
	if err != nil || string(got) != boundCall(chattest.TargetID) {
		t.Errorf("Normalize = %s, %v, want the path rewritten to the target's id", got, err)
	}
	if steps := chattest.CallsTo(rec, "SELECT id, parent_id, name, kind, filter, created_at FROM context\nWHERE parent_id"); len(steps) != 2 ||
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
		"an unknown id":        {boundCall(chattest.TargetID), []sqltest.Response{none()}, "no context"},
		"an unknown path":      {boundCall("/nowhere"), []sqltest.Response{contextOf(contexts.Root, "", "root", "explicit"), none()}, "no context"},
		"an empty path name":   {boundCall("a//b"), nil, "empty context name"},
		"no instruction":       {`{"target":"/a","name":"n.md"}`, nil, "instruction is required"},
		"no name":              {`{"target":"/a","instruction":"x"}`, nil, "name is required"},
		"no target":            {`{"instruction":"x","name":"n.md"}`, nil, "target is required"},
		"an unknown parameter": {`{"target":"/a","instruction":"x","name":"n.md","depth":2}`, nil, "parameters the tool declares"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			s, _ := chattest.Service(t, c.responses...)
			_, err := tools(t, s)["bound_analysis"].Normalize(t.Context(), []byte(c.args))
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Errorf("Normalize = %v, want an error naming %q", err, c.want)
			}
		})
	}
}

func TestTools_BoundAnalysisRunsOnlyWithinAnAnswer(t *testing.T) {
	s, _ := chattest.Service(t)
	if _, err := run(t, tools(t, s)["bound_analysis"], boundCall(chattest.TargetID)); err == nil {
		t.Error("Run = nil, want an error outside an answer")
	}
}

func stopBound(t *testing.T) (string, chat.Interaction) {
	t.Helper()
	opts := chattest.AgentPolicy(t, 4, chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "bound_analysis", Args: boundCall("/harbor")}))
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		chattest.Begun(), chattest.Read(), chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)),
		[]sqltest.Response{contextOf(contexts.Root, "", "root", "explicit"), target(), chattest.PathRows()},
		chattest.Stopped(chattest.Queued(chattest.OwnID, chattest.Question)), []sqltest.Response{chattest.Affected(1)},
	)...)
	events, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventMessageStarted, chat.EventToolCall, chat.EventTurnCommitted, chat.EventInteractionRequired}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	required := events[3].Data.(chat.InteractionRequired).Interactions
	if len(required) != 1 || required[0].Name != "bound_analysis" || required[0].Arguments != boundCall(chattest.TargetID) {
		t.Fatalf("interactions = %+v, want the bound analysis, its target named by id", required)
	}
	if got := chattest.CallsTo(rec, "INSERT INTO chat_session"); len(got) != 0 {
		t.Errorf("child sessions = %+v, want none before the approval", got)
	}
	turn := chattest.CallsTo(rec, "INSERT INTO chat_turn")[0].Args[1].(string)
	return turn, required[0]
}

func TestAnswer_TheBoundAnalysisStopsForApprovalByDefault(t *testing.T) {
	stopBound(t)
}

func TestAnswer_AnApprovalRunsTheChildAndSavesTheAnalysisInTheTarget(t *testing.T) {
	turn, pending := stopBound(t)
	seen := new(chattest.Requests)
	s, rec := chattest.ServiceWith(t, chattest.RecordingPolicy(t, 4, seen, chattest.TextReply(t, findings), chattest.TextReply(t, "Saved it.")), chattest.Script(
		chattest.Opened(pending),
		[]sqltest.Response{chattest.SessionRows(chattest.SessionID), chattest.TurnRows(turn)},
		[]sqltest.Response{contextOf(contexts.Root, "", "root", "explicit"), target(), chattest.PathRows()},
		childStarted(), childCommitted(false),
		analysisSaved(),
		[]sqltest.Response{chattest.Affected(1), chattest.Affected(1), chattest.SessionRows(chattest.SessionID), chattest.Affected(1), chattest.EventWritten(), chattest.EventWritten()},
		chattest.Claimed(), chattest.Committed(), chattest.Released(),
	)...)
	a := chattest.ResumeAnswer(t, s, chat.Decision{CallID: "c1", Decision: chat.DecisionApprove})
	events, err := chattest.Answer(web.WithRequestID(t.Context(), chattest.RequestID), a)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventToolResult, chat.EventTurnCommitted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if out := toolOutput(t, events); out.ItemID != chattest.ItemID || out.Content != findings {
		t.Errorf("output = %+v, want the analysis's id and content", out)
	}
	child := chattest.CallsTo(rec, "INSERT INTO chat_session")
	if len(child) != 1 || child[0].Args[1] != chattest.TargetID || child[0].Args[2] != chattest.SessionID || child[0].Args[3] != 1 || child[0].Args[4] != "c1" {
		t.Fatalf("child inserts = %+v, want one under the target, naming the parent, the call's turn, and the call", child)
	}
	first := seen.Messages()[0]
	if got := chattest.Roles(first); !reflect.DeepEqual(got, []string{"system", "user"}) || first[1].Text != "Summarize the harbor." {
		t.Errorf("child's model call = %+v, want the system prompt and the instruction alone", first)
	}
	appends := chattest.CallsTo(rec, "INSERT INTO chat_turn")
	if len(appends) != 3 || appends[0].Args[0] != chattest.ChildID || appends[1].Args[0] != chattest.SessionID {
		t.Fatalf("appends = %+v, want the child's turn, then the parent's decided call and its answer", appends)
	}
	wantBoundOrigin(t, rec, true)
	var types []string
	for _, e := range outboxtest.Committed(t, rec) {
		types = append(types, e.Type)
	}
	wantTypes := []string{"mikoshi.item.created", "mikoshi.context.item.added", chat.ChatInteractionDecided.Type(), chat.ChatTurnCommitted.Type(), chat.ChatTurnCommitted.Type()}
	if !reflect.DeepEqual(types, wantTypes) {
		t.Errorf("events committed = %v, want %v: the child's turn emits none", types, wantTypes)
	}
}

func TestAnswer_AnAllowRuleOnTheTargetRunsTheBoundAnalysisWithoutAsking(t *testing.T) {
	opts := chattest.AgentPolicy(t, 4, chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "bound_analysis", Args: boundCall(chattest.TargetID)}), chattest.TextReply(t, findings), chattest.TextReply(t, "Saved it."))
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		chattest.Begun(), chattest.Read(), chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)),
		[]sqltest.Response{target(), allowBound()},
		childStarted(), childCommitted(false),
		[]sqltest.Response{none()},
		analysisSaved(),
		chattest.Committed(chattest.Queued(chattest.OwnID, chattest.Question)),
		chattest.Claimed(), chattest.Committed(), chattest.Released(),
	)...)
	events, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventMessageStarted, chat.EventToolCall, chat.EventToolResult, chat.EventTurnCommitted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if out := toolOutput(t, events); out.ItemID != chattest.ItemID || out.Content != findings {
		t.Errorf("output = %+v, want the analysis's id and content", out)
	}
	wantBoundOrigin(t, rec, false)
}

func TestAnswer_ADenyRuleOnTheTargetRefusesTheBoundAnalysis(t *testing.T) {
	opts := chattest.AgentPolicy(t, 4, chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "bound_analysis", Args: boundCall(chattest.TargetID)}), chattest.TextReply(t, "Refused."))
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		chattest.Begun(), chattest.Read(), chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)),
		[]sqltest.Response{target(), chattest.PathRows(
			chattest.StepRule{Context: chattest.ContextID},
			chattest.StepRule{Context: contexts.Root, Depth: 1, ID: chattest.RuleA, Tool: "bound_analysis", Argument: "target", Values: `["` + chattest.TargetID + `"]`, Effect: agent.Deny},
		)},
		chattest.Committed(chattest.Queued(chattest.OwnID, chattest.Question)),
		chattest.Claimed(), chattest.Committed(), chattest.Released(),
	)...)
	events, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	if out := toolOutput(t, events); !strings.Contains(out.Error, "denies") {
		t.Errorf("output = %+v, want the policy's denial", out)
	}
	if got := chattest.CallsTo(rec, "INSERT INTO chat_session"); len(got) != 0 {
		t.Errorf("child sessions = %+v, want none", got)
	}
}

func TestAnswer_AnUnknownTargetIsAnErrorOutput(t *testing.T) {
	opts := chattest.AgentPolicy(t, 4, chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "bound_analysis", Args: boundCall(chattest.TargetID)}), chattest.TextReply(t, "No such context."))
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		chattest.Begun(), chattest.Read(), chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)),
		[]sqltest.Response{none()},
		chattest.Committed(chattest.Queued(chattest.OwnID, chattest.Question)),
		chattest.Claimed(), chattest.Committed(), chattest.Released(),
	)...)
	events, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	if out := toolOutput(t, events); !strings.Contains(out.Error, "no context") {
		t.Errorf("output = %+v, want the unknown target named", out)
	}
	if got := chattest.CallsTo(rec, "WITH RECURSIVE up"); len(got) != 0 {
		t.Errorf("policy walks = %d, want none: an unknown target is refused before the check", len(got))
	}
}

func askRead() sqltest.Response {
	return chattest.PathRows(chattest.StepRule{Context: chattest.TargetID, ID: ruleB, Tool: "read", Effect: agent.Ask}, chattest.StepRule{Context: contexts.Root, Depth: 1})
}

func stopInChild(t *testing.T) (string, string, chat.Interaction) {
	t.Helper()
	readArgs := `{"item_id":"` + itemA + `"}`
	opts := chattest.AgentPolicy(t, 4,
		chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "bound_analysis", Args: boundCall(chattest.TargetID)}),
		chattest.ToolReply(t, chattest.ModelCall{ID: "k1", Name: "read", Args: readArgs}),
	)
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		chattest.Begun(), chattest.Read(), chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)),
		[]sqltest.Response{target(), allowBound()},
		childStarted(), []sqltest.Response{askRead()}, childCommitted(true),
		chattest.Committed(chattest.Queued(chattest.OwnID, chattest.Question)),
		[]sqltest.Response{chattest.Affected(1)},
	)...)
	events, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventMessageStarted, chat.EventToolCall, chat.EventTurnCommitted, chat.EventInteractionRequired}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v: the child's ask stops the parent", got, want)
	}
	required := events[3].Data.(chat.InteractionRequired).Interactions
	if len(required) != 1 || required[0].CallID != "c1/k1" || required[0].Name != "read" || required[0].Arguments != readArgs {
		t.Fatalf("interactions = %+v, want the child's read, its call id under the parent's call", required)
	}
	stored := chattest.CallsTo(rec, "INSERT INTO chat_interaction")
	if len(stored) != 1 || stored[0].Args[1] != chattest.ChildID || stored[0].Args[0] != required[0].ID {
		t.Fatalf("interaction inserts = %+v, want the child's read stored under the child", stored)
	}
	appends := chattest.CallsTo(rec, "INSERT INTO chat_turn")
	if len(appends) != 2 || appends[0].Args[0] != chattest.ChildID || appends[1].Args[0] != chattest.SessionID {
		t.Fatalf("appends = %+v, want the child's turn, then the parent's", appends)
	}
	childTurn, parentTurn := appends[0].Args[1].(string), appends[1].Args[1].(string)
	if strings.Contains(parentTurn, "function_call_output") {
		t.Errorf("parent's turn = %s, want the bound call without an output", parentTurn)
	}
	if committed := outboxtest.Committed(t, rec); len(committed) != 1 || committed[0].Type != chat.ChatTurnCommitted.Type() {
		t.Errorf("events committed = %+v, want the parent's turn alone", committed)
	}
	return childTurn, parentTurn, required[0]
}

func TestAnswer_AnAskInTheChildStopsTheWholeAnswerAndItsApprovalResumesTheChildThenTheParent(t *testing.T) {
	childTurn, parentTurn, pending := stopInChild(t)
	s, rec := chattest.ServiceWith(t, chattest.AgentPolicy(t, 4, chattest.TextReply(t, findings), chattest.TextReply(t, "Saved it.")), chattest.Script(
		[]sqltest.Response{chattest.Affected(1), childPending("c1", "k1", pending), chattest.Affected(1)},
		[]sqltest.Response{chattest.SessionRows(chattest.SessionID), chattest.TurnRows(parentTurn)},
		[]sqltest.Response{target(), allowBound()},
		[]sqltest.Response{callTurn(1), childRows(), childRows(), chattest.TurnRows(childTurn)},
		[]sqltest.Response{askRead(), subtree(), itemRows(itemA), chunkRows("the harbor lies north")},
		[]sqltest.Response{chattest.Affected(1), chattest.Affected(1), childRows(), chattest.Affected(1)},
		childCommitted(false),
		[]sqltest.Response{none()},
		analysisSaved(),
		[]sqltest.Response{chattest.Affected(1), chattest.SessionRows(chattest.SessionID), chattest.Affected(1), chattest.EventWritten(), chattest.EventWritten()},
		chattest.Claimed(), chattest.Committed(), chattest.Released(),
	)...)
	a := chattest.ResumeAnswer(t, s, chat.Decision{CallID: "c1/k1", Decision: chat.DecisionApprove})
	events, err := chattest.Answer(web.WithRequestID(t.Context(), chattest.RequestID), a)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventToolResult, chat.EventTurnCommitted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if out := toolOutput(t, events); out.ItemID != chattest.ItemID || out.Content != findings {
		t.Errorf("output = %+v, want the analysis's id and content", out)
	}
	decided := chattest.CallsTo(rec, "UPDATE chat_interaction")
	if len(decided) != 1 || decided[0].Args[0] != "approve" || decided[0].Args[6] != pending.ID || decided[0].Args[7] != chattest.ChildID {
		t.Fatalf("decisions = %+v, want the child's read approved under the child", decided)
	}
	appends := chattest.CallsTo(rec, "INSERT INTO chat_turn")
	if len(appends) != 4 || appends[0].Args[0] != chattest.ChildID || appends[1].Args[0] != chattest.ChildID || appends[2].Args[0] != chattest.SessionID || appends[3].Args[0] != chattest.SessionID {
		t.Fatalf("appends = %+v, want the child's decided call and answer, then the parent's", appends)
	}
	wantBoundOrigin(t, rec, false)
	origin := chattest.CallsTo(rec, "INSERT INTO analysis")[0].Args
	var cited []map[string]any
	if err := json.Unmarshal([]byte(origin[9].(string)), &cited); err != nil || len(cited) != 1 || cited[0]["handle"] != "h1" {
		t.Errorf("citations = %s, want h1, the child's read chunk", origin[9])
	}
	var decidedEvents []string
	for _, e := range outboxtest.Committed(t, rec) {
		if e.Type == chat.ChatInteractionDecided.Type() {
			decidedEvents = append(decidedEvents, e.Subject+" "+string(e.Data))
		}
	}
	if len(decidedEvents) != 1 || !strings.HasPrefix(decidedEvents[0], chattest.SessionID+" ") || !strings.Contains(decidedEvents[0], pending.ID) {
		t.Fatalf("decided events = %v, want one, about the parent session, naming the child's read", decidedEvents)
	}
}

func TestAnswer_AnInterruptingMessageWhileAChildsCallIsPendingDeniesTheBoundCallAndLeavesTheChild(t *testing.T) {
	_, parentTurn, pending := stopInChild(t)
	const text = "Never mind; just say hello."
	seen := new(chattest.Requests)
	s, rec := chattest.ServiceWith(t, chattest.RecordingPolicy(t, 2, seen, chattest.TextReply(t, "Hello.")), chattest.Script(
		[]sqltest.Response{chattest.Affected(1), chattest.Affected(0), childPending("c1", "k1", pending), chattest.Affected(1), chattest.QueuedRows(chattest.Interrupting(chattest.OwnID, text))},
		[]sqltest.Response{chattest.SessionRows(chattest.SessionID), chattest.TurnRows(parentTurn)},
		[]sqltest.Response{chattest.Affected(1), chattest.Affected(1), chattest.SessionRows(chattest.SessionID), chattest.Affected(1), chattest.EventWritten(), chattest.EventWritten()},
		chattest.Claimed(chattest.Interrupting(chattest.OwnID, text)), chattest.Committed(chattest.Interrupting(chattest.OwnID, text)), chattest.Released(),
	)...)
	ctx := web.WithRequestID(t.Context(), chattest.RequestID)
	a, msg, err := s.Begin(ctx, chattest.ContextID, chattest.SessionID, chat.SendMessage{Text: text, Interrupt: true})
	if err != nil || a == nil || msg != nil {
		t.Fatalf("Begin = %v, %+v, %v, want an answer", a, msg, err)
	}
	events, err := chattest.Answer(ctx, a)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := events[0].Data.(chat.ToolResult); got.CallID != "c1" || got.Name != "bound_analysis" ||
		got.Output != `{"error":"the person denied the call","note":"Never mind; just say hello."}` {
		t.Errorf("tool_result = %+v, want the bound call denied with the message's text as its note", got)
	}
	if calls := seen.Messages(); len(calls) != 1 || !reflect.DeepEqual(chattest.Roles(calls[0]), []string{"system", "user", "assistant", "tool", "user"}) || calls[0][4].Text != text {
		t.Errorf("model calls = %v, want one by the parent: the bound call's denial, then the message", calls)
	}
	decided := chattest.CallsTo(rec, "UPDATE chat_interaction")
	if len(decided) != 1 || decided[0].Args[0] != "deny" || decided[0].Args[1] != text || decided[0].Args[6] != pending.ID || decided[0].Args[7] != chattest.ChildID {
		t.Fatalf("decisions = %+v, want the child's read denied under the child with the message's text", decided)
	}
	appends := chattest.CallsTo(rec, "INSERT INTO chat_turn")
	if len(appends) != 2 || appends[0].Args[0] != chattest.SessionID || appends[1].Args[0] != chattest.SessionID {
		t.Errorf("appends = %+v, want the parent's decided turn and answer, none of the child's", appends)
	}
	if got := chattest.CallsTo(rec, "INSERT INTO analysis"); len(got) != 0 {
		t.Errorf("analysis inserts = %+v, want none: the child is not resumed", got)
	}
	var types []string
	for _, e := range outboxtest.Committed(t, rec) {
		types = append(types, e.Type)
	}
	if want := []string{chat.ChatInteractionDecided.Type(), chat.ChatTurnCommitted.Type(), chat.ChatTurnCommitted.Type()}; !reflect.DeepEqual(types, want) {
		t.Fatalf("events committed = %v, want %v", types, want)
	}
	outboxtest.Want(t, outboxtest.Committed(t, rec)[0], chat.ChatInteractionDecided.Type(), chattest.SessionID, chattest.RequestID, map[string]any{
		"session_id":  chattest.SessionID,
		"decision_id": decided[0].Args[2],
		"calls":       []any{map[string]any{"interaction_id": pending.ID, "tool": "read", "decision": "deny"}},
	})
}

func TestAnswer_ATargetThatNamesAnotherContextSinceTheApprovalIsRefused(t *testing.T) {
	turn, pending := stopBound(t)
	const movedID = "0190a5d1-7a2b-7c3d-8e4f-0000000000c8"
	s, rec := chattest.ServiceWith(t, chattest.AgentPolicy(t, 4, chattest.TextReply(t, "It moved.")), chattest.Script(
		chattest.Opened(pending),
		[]sqltest.Response{chattest.SessionRows(chattest.SessionID), chattest.TurnRows(turn)},
		[]sqltest.Response{contextOf(contexts.Root, "", "root", "explicit"), contextOf(movedID, contexts.Root, "harbor", "explicit"), chattest.PathRows()},
		[]sqltest.Response{chattest.Affected(1), chattest.Affected(1), chattest.SessionRows(chattest.SessionID), chattest.Affected(1), chattest.EventWritten(), chattest.EventWritten()},
		chattest.Claimed(), chattest.Committed(), chattest.Released(),
	)...)
	a := chattest.ResumeAnswer(t, s, chat.Decision{CallID: "c1", Decision: chat.DecisionApprove})
	events, err := chattest.Answer(web.WithRequestID(t.Context(), chattest.RequestID), a)
	if err != nil {
		t.Fatal(err)
	}
	if out := toolOutput(t, events); !strings.Contains(out.Error, "another context than the one approved") {
		t.Errorf("output = %+v, want the refusal of a target that moved", out)
	}
	if got := chattest.CallsTo(rec, "INSERT INTO chat_session"); len(got) != 0 {
		t.Errorf("child sessions = %+v, want none", got)
	}
}
