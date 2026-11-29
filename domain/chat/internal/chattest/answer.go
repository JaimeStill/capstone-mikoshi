package chattest

import (
	"context"
	"database/sql/driver"
	"reflect"
	"strings"
	"testing"

	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
)

// OwnID is the id of the message that begins an answer, [Question];
// QueuedID is a message queued behind it.
const (
	OwnID    = "0190a5d1-7a2b-7c3d-8e4f-0000000000e1"
	QueuedID = "0190a5d1-7a2b-7c3d-8e4f-0000000000e2"
	Question = "where is the harbor?"
)

// QueuedRows is one queued message row per message.
func QueuedRows(messages ...chat.QueuedMessage) sqltest.Response {
	r := sqltest.Response{Columns: []string{"id", "text", "interrupt", "queued_at"}}
	for _, m := range messages {
		r.Rows = append(r.Rows, []driver.Value{m.ID, m.Text, m.Interrupt, Stamp})
	}
	return r
}

// Queued is a message of id and text, queued at [Stamp].
func Queued(id, text string) chat.QueuedMessage {
	return chat.QueuedMessage{ID: id, Text: text, QueuedAt: Stamp}
}

// Interrupting is [Queued] marked to interrupt the answer in progress.
func Interrupting(id, text string) chat.QueuedMessage {
	m := Queued(id, text)
	m.Interrupt = true
	return m
}

// Begun is the responses to [chat.Service.Begin] in a session whose lease
// is free, which queues [Question] as [OwnID].
func Begun() []sqltest.Response {
	return []sqltest.Response{Affected(1), Affected(1), QueuedRows(Queued(OwnID, Question))}
}

// Read is the responses to the read of [SessionID] with the turns prior.
func Read(prior ...string) []sqltest.Response {
	return []sqltest.Response{SessionRows(SessionID), TurnRows(prior...)}
}

// Claimed is the responses to a model call's take of the queue that takes
// messages, or with none given, finds the queue empty.
func Claimed(messages ...chat.QueuedMessage) []sqltest.Response {
	if len(messages) == 0 {
		return []sqltest.Response{Affected(1), QueuedRows()}
	}
	return []sqltest.Response{Affected(1), QueuedRows(messages...), Affected(int64(len(messages)))}
}

// Waiting is the responses to a renewal of the lease whose read of the
// queue finds messages and takes none of them.
func Waiting(messages ...chat.QueuedMessage) []sqltest.Response {
	return []sqltest.Response{Affected(1), QueuedRows(messages...)}
}

// Released is the responses to an answer's settle that finds the queue
// empty and releases the lease.
func Released() []sqltest.Response {
	return []sqltest.Response{Affected(1), QueuedRows(), Affected(1)}
}

// Committed is the responses to a turn's commit, which deletes the
// messages took from the queue and writes the turn's event.
func Committed(took ...chat.QueuedMessage) []sqltest.Response {
	out := []sqltest.Response{Affected(1)}
	if len(took) > 0 {
		out = append(out, Affected(int64(len(took))))
	}
	return append(out, SessionRows(SessionID), Affected(1), EventWritten())
}

// Stopped is [Committed] for a turn that stops on a pending call and
// stores its interaction.
func Stopped(took ...chat.QueuedMessage) []sqltest.Response {
	out := []sqltest.Response{Affected(1)}
	if len(took) > 0 {
		out = append(out, Affected(int64(len(took))))
	}
	return append(out, SessionRows(SessionID), Affected(1), Affected(1), EventWritten())
}

// Opened is the responses to [chat.Service.Resume]'s open of a session
// that waits on the interactions pending.
func Opened(pending ...chat.Interaction) []sqltest.Response {
	return []sqltest.Response{Affected(1), PendingRows(pending...), Affected(1)}
}

// Script joins parts into one driver script, in order.
func Script(parts ...[]sqltest.Response) []sqltest.Response {
	var out []sqltest.Response
	for _, p := range parts {
		out = append(out, p...)
	}
	return out
}

// BeginAnswer begins an answer to [Question] in [SessionID], failing the
// test unless s answers rather than queues.
func BeginAnswer(t *testing.T, s *chat.Service) *chat.Answer {
	t.Helper()
	a, msg, err := s.Begin(t.Context(), ContextID, SessionID, chat.SendMessage{Text: Question})
	if err != nil {
		t.Fatal(err)
	}
	if a == nil || msg != nil {
		t.Fatalf("Begin = %v, %+v, want an answer", a, msg)
	}
	return a
}

// ResumeAnswer resumes [SessionID]'s stopped answer with decisions under
// [RequestID].
func ResumeAnswer(t *testing.T, s *chat.Service, decisions ...chat.Decision) *chat.Answer {
	t.Helper()
	a, err := s.Resume(web.WithRequestID(t.Context(), RequestID), ContextID, SessionID, chat.Decisions{Decisions: decisions})
	if err != nil {
		t.Fatal(err)
	}
	return a
}

// Answer runs a and returns the events it sent and its error.
func Answer(ctx context.Context, a *chat.Answer) ([]chat.Event, error) {
	var events []chat.Event
	err := a.Run(ctx, func(e chat.Event) { events = append(events, e) })
	return events, err
}

// Names returns each event's name, in order.
func Names(events []chat.Event) []string {
	var out []string
	for _, e := range events {
		out = append(out, e.Name)
	}
	return out
}

// Started returns the data of each message_started event, in order.
func Started(t *testing.T, events []chat.Event) []chat.MessageStarted {
	t.Helper()
	var out []chat.MessageStarted
	for _, e := range events {
		if e.Name == chat.EventMessageStarted {
			out = append(out, e.Data.(chat.MessageStarted))
		}
	}
	return out
}

// WantTakenWithTheirTurns fails the test unless rec deleted the queued
// messages want, one delete per turn, each in its turn's transaction:
// the lease renewed, the delete, the session touched, the turn appended.
func WantTakenWithTheirTurns(t *testing.T, rec *sqltest.Recorder, want ...[]string) {
	t.Helper()
	calls := rec.Calls()
	var got [][]string
	for i, c := range calls {
		if !strings.HasPrefix(c.SQL, "DELETE FROM chat_queued_message") {
			continue
		}
		var ids []string
		for _, a := range c.Args[1:] {
			ids = append(ids, a.(string))
		}
		got = append(got, ids)
		if i < 2 || i+2 >= len(calls) || calls[i-2].Op != sqltest.OpBegin || c.Args[0] != SessionID ||
			!strings.HasPrefix(calls[i-1].SQL, "UPDATE chat_session SET lease_expires_at") ||
			!strings.HasPrefix(calls[i+1].SQL, "UPDATE chat_session SET active_at") ||
			!strings.HasPrefix(calls[i+2].SQL, "INSERT INTO chat_turn") {
			t.Errorf("queue delete at call %d is not the turn's transaction: renew, delete, touch, append", i)
		}
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("queue deletes = %v, want each turn's messages deleted with it: %v", got, want)
	}
}
