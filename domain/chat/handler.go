package chat

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-database"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"

	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const (
	maxMessageBody = 1 << 16
	maxSaveBody    = 1 << 12
	maxNameBody    = 1 << 12
	maxRuleBody    = 1 << 14
	maxDecideBody  = 1 << 16
	finalWrite     = 5 * time.Second
)

type handler struct {
	service *Service
	items   string
	limits  web.Limits
	stream  web.EventStream
	logger  *slog.Logger
}

// SendMessage is the message route's input: Text, the person's message;
// Interrupt, which has the running answer take the message ahead of its
// next model call rather than once it settles, or, while the session
// holds calls pending a decision, denies them with the message's text as
// the note and answers the message; and To, the id of a sub-agent of the
// session, its child session's, to send the message to rather than to the
// main agent.
type SendMessage struct {
	Text      string `json:"text"`
	Interrupt bool   `json:"interrupt"`
	To        string `json:"to"`
}

// RenameSession is the rename route's input: Name, the session's new
// name.
type RenameSession struct {
	Name string `json:"name"`
}

// SaveAnswer is the save route's input: Seq, the number of the session's
// turn whose answer is saved, and Name, the saved item's name, the
// default when empty.
type SaveAnswer struct {
	Seq  int    `json:"seq"`
	Name string `json:"name"`
}

// CreateRule is the rules route's input: Tool, the tool the rule applies
// to; Argument, an argument the tool declares, which the rule matches by
// its Values, or empty for a rule on every call of the tool; and Effect,
// allow, deny, or ask.
type CreateRule struct {
	Tool     string       `json:"tool"`
	Argument string       `json:"argument"`
	Values   []string     `json:"values"`
	Effect   agent.Effect `json:"effect"`
}

// The decisions a person makes on a pending call.
const (
	DecisionApprove = "approve"
	DecisionDeny    = "deny"
)

// Decisions is the decisions route's input: one [Decision] for each call
// the session holds pending.
type Decisions struct {
	Decisions []Decision `json:"decisions"`
}

// Decision is a person's decision on one pending call: ID, the id of the
// call's [Interaction], or CallID, the call's id, or both, when they name
// the same call; Decision, approve or deny; Note, sent to the model with
// a denial; and Always, on an approval, which also allows the tool's
// later calls with the same value of its permission key, or every call of
// a tool that declares none, in the session's context's subtree.
type Decision struct {
	ID       string `json:"id"`
	CallID   string `json:"call_id"`
	Decision string `json:"decision"`
	Note     string `json:"note"`
	Always   bool   `json:"always"`
}

// Routes builds the layer's route group, /contexts, which the composition
// root mounts beside the contexts layer's group of the same prefix: the
// create of a session under a context, a POST of /{id}/sessions with no
// body, answering 201 with the session and a Location of the request's
// path, then the session's id; the paged read of a context's sessions,
// newest first, a GET of /{id}/sessions under limits; the read of one
// session with its turns and its queued messages, a GET of
// /{id}/sessions/{session}; the read of a sub-agent's transcript, one
// child session of the session as the session read's children list it,
// with its turns, a GET of /{id}/sessions/{session}/children/{child}
// answering 200 with the [ChildTranscript]; the rename of a session, a PUT
// of /{id}/sessions/{session} with a [RenameSession] body, answering 200
// with the session; its deletion, a DELETE of the same path, answering
// 204, or 409 while an answer holds the session; and the save and unsave of a
// session, a PUT and a DELETE of /{id}/sessions/{session}/saved, each
// answering 204 whether or not the session was saved before; and a
// person's message to a session, a POST of
// /{id}/sessions/{session}/messages with a [SendMessage] body, answering
// 200 with the answer's event stream through stream, each [Event] an
// event of its name with its data as JSON, or, while another answer
// holds the session, or the session holds calls pending a decision and
// the message does not interrupt, or the
// message is sent to a sub-agent that runs or is paused, 202 with the
// [QueuedMessage] an answer takes, whose id the message_started
// announcing it carries; an interrupting message to a session holding
// calls pending a decision denies them with its text as the note and
// answers 200 with the stream of the answer to it; a person's response to
// the session's pending calls, a POST of
// /{id}/sessions/{session}/decisions with a [Decisions] body, answering
// 200 with the resumed answer's event stream as the message route does,
// or 409 when the session holds no pending call or another answer holds
// its lease; and the saving of a turn's answer as an analysis item, a
// POST of /{id}/sessions/{session}/analyses with a [SaveAnswer] body,
// answering 201 with the item and a Location of items, the items route
// group's path, then the item's id; the read of a context's rules, its
// own and those it inherits, a GET of /{id}/rules answering 200 with
// [ContextRules]; the add of a rule, a POST of /{id}/rules with a
// [CreateRule] body, answering 201 with the [Rule] and a Location of the
// request's path, then the rule's id; and the removal of a rule, a DELETE
// of /{id}/rules/{rule}, answering 204. When the stream ends because the
// service is shutting down, the handler writes a last error event, reason
// shutdown, and returns. logger records the cause of every 5xx the
// group's error writer sends, and of an answer that ends with an error.
// Every refusal is a problem response: a malformed id or body, an empty
// message, a sort or filter, or a cursor the read did not issue, a turn
// number below 1, a turn with no answer text, a rule naming an unknown
// tool, an argument its tool does not declare, an effect other than
// allow, deny, or ask, or an argument with no values, or decisions that
// do not decide each pending call exactly once, or name a decision other
// than approve or deny, or always on a denial, a 400, an unknown context,
// session, turn, or rule, a session or rule of another context, or a
// message's to or a transcript read's child that names no sub-agent of
// the session, a 404, and no configured agent or an unreachable database
// a 503.
func Routes(service *Service, limits web.Limits, stream web.EventStream, items string, logger *slog.Logger) *web.Group {
	h := &handler{service: service, items: items, limits: limits, stream: stream, logger: logger}
	g := web.NewGroup("/contexts")
	g.SetErrorWriter(web.NewErrorWriter(logger, status))
	g.HandleErr("POST", "/{id}/sessions", h.create)
	g.HandleErr("GET", "/{id}/sessions", h.list)
	g.HandleErr("GET", "/{id}/sessions/{session}", h.find)
	g.HandleErr("GET", "/{id}/sessions/{session}/children/{child}", h.findChild)
	g.HandleErr("PUT", "/{id}/sessions/{session}", h.rename)
	g.HandleErr("DELETE", "/{id}/sessions/{session}", h.delete)
	g.HandleErr("PUT", "/{id}/sessions/{session}/saved", h.save)
	g.HandleErr("DELETE", "/{id}/sessions/{session}/saved", h.unsave)
	g.HandleErr("POST", "/{id}/sessions/{session}/messages", h.message)
	g.HandleErr("POST", "/{id}/sessions/{session}/decisions", h.decide)
	g.HandleErr("POST", "/{id}/sessions/{session}/analyses", h.saveAnswer)
	g.HandleErr("GET", "/{id}/rules", h.rules)
	g.HandleErr("POST", "/{id}/rules", h.addRule)
	g.HandleErr("DELETE", "/{id}/rules/{rule}", h.removeRule)
	return g
}

// SessionRoutes builds the route group /sessions, which the composition
// root mounts beside the others: the paged read of every context's
// sessions, the latest active first, a GET of the group's root under
// limits, answering 200 with a page of [ListedSession]; and the paged
// search of what was said in them, the latest first, a GET of /said,
// answering 200 with a page of [SaidTurn], or 504 when it took too long.
// A sort, a filter that isn't the read's, or a cursor the read did not
// issue is a 400.
func SessionRoutes(service *Service, limits web.Limits, logger *slog.Logger) *web.Group {
	h := &handler{service: service, limits: limits, logger: logger}
	g := web.NewGroup("/sessions")
	g.SetErrorWriter(web.NewErrorWriter(logger, status))
	g.HandleErr("GET", "", h.listAll)
	g.HandleErr("GET", "/said", h.said)
	return g
}

// ToolRoutes builds the layer's route group /tools, which the
// composition root mounts beside the others: the read of the agent's
// tools, a GET of the group's root answering 200 with the [ToolList], the
// tools a rule names and their defaults and permission keys.
func ToolRoutes(service *Service, logger *slog.Logger) *web.Group {
	h := &handler{service: service, logger: logger}
	g := web.NewGroup("/tools")
	g.SetErrorWriter(web.NewErrorWriter(logger, status))
	g.HandleErr("GET", "", h.tools)
	return g
}

func (h *handler) tools(w http.ResponseWriter, _ *http.Request) error {
	return web.WriteJSON(w, http.StatusOK, h.service.ToolList())
}

func (h *handler) saveAnswer(w http.ResponseWriter, r *http.Request) error {
	contextID, id, err := sessionPath(r)
	if err != nil {
		return err
	}
	body, err := web.DecodeJSON[SaveAnswer](w, r, maxSaveBody)
	if err != nil {
		return err
	}
	item, err := h.service.SaveAnswer(r.Context(), contextID, id, body)
	if err != nil {
		return err
	}
	w.Header().Set("Location", h.items+"/"+item.ID)
	return web.WriteJSON(w, http.StatusCreated, item)
}

func (h *handler) message(w http.ResponseWriter, r *http.Request) error {
	contextID, id, err := sessionPath(r)
	if err != nil {
		return err
	}
	body, err := web.DecodeJSON[SendMessage](w, r, maxMessageBody)
	if err != nil {
		return err
	}
	answer, queued, err := h.service.Begin(r.Context(), contextID, id, body)
	if err != nil {
		return err
	}
	if queued != nil {
		return web.WriteJSON(w, http.StatusAccepted, queued)
	}
	h.serve(w, r, id, answer)
	return nil
}

func (h *handler) decide(w http.ResponseWriter, r *http.Request) error {
	contextID, id, err := sessionPath(r)
	if err != nil {
		return err
	}
	body, err := web.DecodeJSON[Decisions](w, r, maxDecideBody)
	if err != nil {
		return err
	}
	answer, err := h.service.Resume(r.Context(), contextID, id, body)
	if err != nil {
		return err
	}
	h.serve(w, r, id, answer)
	return nil
}

func (h *handler) serve(w http.ResponseWriter, r *http.Request, id string, answer *Answer) {
	defer func() {
		if err := answer.Release(r.Context()); err != nil {
			h.logger.WarnContext(r.Context(), "chat: release the lease", "session", id, "error", err)
		}
	}()
	shutdown := false
	err := h.stream.Serve(w, r, func(ctx context.Context, s *web.EventSender) error {
		err := answer.Run(ctx, func(e Event) {
			if data, err := json.Marshal(e.Data); err == nil {
				_ = s.Send(sse.Event{Type: e.Name, Data: data})
			}
		})
		shutdown = ctx.Err() != nil && r.Context().Err() == nil
		return err
	})
	if shutdown {
		err = errors.Join(err, final(w, Event{Name: EventError, Data: Failure{Reason: ReasonShutdown, Message: "the service is shutting down"}}))
	}
	if err != nil && r.Context().Err() == nil {
		h.logger.WarnContext(r.Context(), "chat: the answer ended with an error", "session", id, "error", err)
	}
}

func final(w http.ResponseWriter, e Event) error {
	data, err := json.Marshal(e.Data)
	if err != nil {
		return err
	}
	rc := http.NewResponseController(w)
	if err := rc.SetWriteDeadline(time.Now().Add(finalWrite)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		return err
	}
	if err := sse.NewEncoder(w).Encode(sse.Event{Type: e.Name, Data: data}); err != nil {
		return err
	}
	return rc.Flush()
}

func (h *handler) create(w http.ResponseWriter, r *http.Request) error {
	contextID, err := web.PathUUID(r, "id")
	if err != nil {
		return err
	}
	session, err := h.service.Create(r.Context(), contextID)
	if err != nil {
		return err
	}
	w.Header().Set("Location", r.URL.Path+"/"+session.ID)
	return web.WriteJSON(w, http.StatusCreated, session)
}

func (h *handler) list(w http.ResponseWriter, r *http.Request) error {
	contextID, err := web.PathUUID(r, "id")
	if err != nil {
		return err
	}
	q, err := web.ParseQuery(r.URL.Query(), h.limits)
	if err != nil {
		return err
	}
	sessions, paging, err := h.service.Sessions(r.Context(), contextID, q)
	if err != nil {
		return err
	}
	return web.WriteJSON(w, http.StatusOK, web.NewPage(sessions, q, paging))
}

func (h *handler) said(w http.ResponseWriter, r *http.Request) error {
	q, err := web.ParseQuery(r.URL.Query(), h.limits)
	if err != nil {
		return err
	}
	turns, paging, err := h.service.Said(r.Context(), q)
	if err != nil {
		return err
	}
	return web.WriteJSON(w, http.StatusOK, web.NewPage(turns, q, paging))
}

func (h *handler) listAll(w http.ResponseWriter, r *http.Request) error {
	q, err := web.ParseQuery(r.URL.Query(), h.limits)
	if err != nil {
		return err
	}
	sessions, paging, err := h.service.AllSessions(r.Context(), q)
	if err != nil {
		return err
	}
	return web.WriteJSON(w, http.StatusOK, web.NewPage(sessions, q, paging))
}

func (h *handler) find(w http.ResponseWriter, r *http.Request) error {
	contextID, id, err := sessionPath(r)
	if err != nil {
		return err
	}
	t, err := h.service.Find(r.Context(), contextID, id)
	if err != nil {
		return err
	}
	return web.WriteJSON(w, http.StatusOK, t)
}

func (h *handler) findChild(w http.ResponseWriter, r *http.Request) error {
	contextID, id, err := sessionPath(r)
	if err != nil {
		return err
	}
	child, err := web.PathUUID(r, "child")
	if err != nil {
		return err
	}
	t, err := h.service.FindChild(r.Context(), contextID, id, child)
	if err != nil {
		return err
	}
	return web.WriteJSON(w, http.StatusOK, t)
}

func (h *handler) rename(w http.ResponseWriter, r *http.Request) error {
	contextID, id, err := sessionPath(r)
	if err != nil {
		return err
	}
	body, err := web.DecodeJSON[RenameSession](w, r, maxNameBody)
	if err != nil {
		return err
	}
	renamed, err := h.service.Rename(r.Context(), contextID, id, body)
	if err != nil {
		return err
	}
	return web.WriteJSON(w, http.StatusOK, renamed)
}

func (h *handler) delete(w http.ResponseWriter, r *http.Request) error {
	contextID, id, err := sessionPath(r)
	if err != nil {
		return err
	}
	if err := h.service.Delete(r.Context(), contextID, id); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (h *handler) save(w http.ResponseWriter, r *http.Request) error {
	contextID, id, err := sessionPath(r)
	if err != nil {
		return err
	}
	if err := h.service.Save(r.Context(), contextID, id); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (h *handler) unsave(w http.ResponseWriter, r *http.Request) error {
	contextID, id, err := sessionPath(r)
	if err != nil {
		return err
	}
	if err := h.service.Unsave(r.Context(), contextID, id); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (h *handler) rules(w http.ResponseWriter, r *http.Request) error {
	contextID, err := web.PathUUID(r, "id")
	if err != nil {
		return err
	}
	rules, err := h.service.Rules(r.Context(), contextID)
	if err != nil {
		return err
	}
	return web.WriteJSON(w, http.StatusOK, rules)
}

func (h *handler) addRule(w http.ResponseWriter, r *http.Request) error {
	contextID, err := web.PathUUID(r, "id")
	if err != nil {
		return err
	}
	body, err := web.DecodeJSON[CreateRule](w, r, maxRuleBody)
	if err != nil {
		return err
	}
	rule, err := h.service.AddRule(r.Context(), contextID, body)
	if err != nil {
		return err
	}
	w.Header().Set("Location", r.URL.Path+"/"+rule.ID)
	return web.WriteJSON(w, http.StatusCreated, rule)
}

func (h *handler) removeRule(w http.ResponseWriter, r *http.Request) error {
	contextID, err := web.PathUUID(r, "id")
	if err != nil {
		return err
	}
	id, err := web.PathUUID(r, "rule")
	if err != nil {
		return err
	}
	if err := h.service.RemoveRule(r.Context(), contextID, id); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func sessionPath(r *http.Request) (string, string, error) {
	contextID, err := web.PathUUID(r, "id")
	if err != nil {
		return "", "", err
	}
	id, err := web.PathUUID(r, "session")
	if err != nil {
		return "", "", err
	}
	return contextID, id, nil
}

func status(err error) (web.Problem, bool) {
	switch {
	case errors.Is(err, ErrValidation), errors.Is(err, query.ErrDirectives):
		return web.Problem{Status: http.StatusBadRequest}, true
	case errors.Is(err, ErrContextNotFound):
		return web.Problem{Status: http.StatusNotFound, Detail: ErrContextNotFound.Error()}, true
	case errors.Is(err, ErrSessionNotFound):
		return web.Problem{Status: http.StatusNotFound, Detail: ErrSessionNotFound.Error()}, true
	case errors.Is(err, ErrSubagentNotFound):
		return web.Problem{Status: http.StatusNotFound, Detail: ErrSubagentNotFound.Error()}, true
	case errors.Is(err, ErrRuleNotFound):
		return web.Problem{Status: http.StatusNotFound, Detail: ErrRuleNotFound.Error()}, true
	case errors.Is(err, ErrNothingPending):
		return web.Problem{Status: http.StatusConflict, Detail: ErrNothingPending.Error()}, true
	case errors.Is(err, ErrSessionBusy):
		return web.Problem{Status: http.StatusConflict, Detail: ErrSessionBusy.Error()}, true
	case errors.Is(err, ErrTurnNotFound):
		return web.Problem{Status: http.StatusNotFound, Detail: ErrTurnNotFound.Error()}, true
	case errors.Is(err, ErrSaidTooLong):
		return web.Problem{Status: http.StatusGatewayTimeout, Detail: ErrSaidTooLong.Error()}, true
	case errors.Is(err, ErrNoAgent):
		return web.Problem{Status: http.StatusServiceUnavailable, Detail: ErrNoAgent.Error()}, true
	case errors.Is(err, database.ErrNotReady), errors.Is(err, sqlate.ErrConnectionFailed):
		return web.Problem{Status: http.StatusServiceUnavailable}, true
	}
	return web.Problem{}, false
}
