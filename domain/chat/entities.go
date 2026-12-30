package chat

import (
	"bytes"
	"encoding/json"
	"fmt"
	"time"

	"github.com/standards-lab/go-ai/protocol"

	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

// Session is one chat session as the read presents it: its id, the
// context it belongs to, its name, the beginning of its first message
// until a person names it, null before either, whether a person marked it
// saved, when it was created, and when it was last active, which a
// committed model call moves. The json tags are the scan contract: the
// read's columns carry the same names. ExpiresAt is always null, since no
// session expires; it stands for the clients that read it.
type Session struct {
	ID        string     `json:"id"`
	ContextID string     `json:"context_id"`
	Name      *string    `json:"name"`
	Saved     bool       `json:"saved"`
	CreatedAt time.Time  `json:"created_at"`
	ActiveAt  time.Time  `json:"active_at"`
	ExpiresAt *time.Time `json:"expires_at"`
}

// ListedSession is one session of the read of every context's sessions:
// the session; its context's path, the contexts from the root down to it;
// and whether it waits on a person's decision, on a call of its own or of
// one of its paused sub-agents, which the read of the session lists as
// pending. The json tags are the scan contract; no column fills Path,
// which the read takes from the paths of its page's contexts.
type ListedSession struct {
	Session
	Path          []ContextStep `json:"path"`
	NeedsDecision bool          `json:"needs_decision"`
}

// SaidTurn is one turn in which each word that was looked for was said,
// as [Service.Said] presents it: its session, by its id, its context's,
// its name, and its context's path; the turn, by its place in the session
// and when it was committed; and Passage, a part of one message of the
// turn, with Role saying whose, user for a person's and assistant for the
// agent's. Of the turn's messages and their parts it is the one that
// holds the most of the words: on one line, at most about 200 characters,
// cut between words where it can be and never within a character, with an
// ellipsis where the message goes on. The json tags are the scan
// contract; no column fills Path, Role, and Passage, which the read takes
// from the paths and the messages of its page.
type SaidTurn struct {
	SaidAt    time.Time     `json:"said_at"`
	SessionID string        `json:"session_id"`
	Seq       int           `json:"seq"`
	ContextID string        `json:"context_id"`
	Name      *string       `json:"name"`
	Path      []ContextStep `json:"path"`
	Role      protocol.Role `json:"role"`
	Passage   string        `json:"passage"`
}

// ContextStep is one context of a path, as a [ListedSession]'s: its id
// and its name.
type ContextStep struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// Turn is one committed model call of a session: its place in the
// session, from 1, its items in session order, when it was committed, and
// its citations, resolved from the session's items through this turn as
// its turn_committed resolved them, empty when its answer text cites
// nothing. The json tags are the scan contract; no column fills
// Citations, which the read resolves after the scan.
type Turn struct {
	Seq       int64      `json:"seq"`
	Items     Items      `json:"items"`
	CreatedAt time.Time  `json:"created_at"`
	Citations []Citation `json:"citations"`
}

// Transcript is a session with its turns, oldest first, the messages
// queued to it that the answer holding its lease has not taken, in the
// order they arrived, the calls pending a person's decision that its
// answer waits on, its own in the order the model made them, then those
// of each paused child session, then the decided calls of each paused
// child session that waits for a free slot to run them, and its child
// sessions, the sub-agents
// its start_subagent calls started, in the order they started, as the
// read of one session presents it.
type Transcript struct {
	Session
	Turns    []Turn          `json:"turns"`
	Queued   []QueuedMessage `json:"queued"`
	Pending  []Interaction   `json:"pending"`
	Children []Child         `json:"children"`
}

// ChildStatus is the state of a child session's run.
type ChildStatus string

// The states of a child session's run: its sub-agent runs; waits on a
// person's decision; finished, its answer saved as an analysis; was
// stopped; or failed.
const (
	ChildRunning  ChildStatus = "running"
	ChildPaused   ChildStatus = "paused"
	ChildFinished ChildStatus = "finished"
	ChildStopped  ChildStatus = "stopped"
	ChildFailed   ChildStatus = "failed"
)

// Child is one child session as the session read lists it: its id, which
// start_subagent's output and the stream's agent member carry; the id of
// the call that started it and the seq of the parent's turn holding the
// call; its target context; the name of the analysis it saves; its status;
// the analysis item it last saved, null until it first finishes; and when
// its latest run started and ended, ended_at null while it runs or waits.
// A resume by relay_to_subagent starts a new run. The json tags are the
// scan contract.
type Child struct {
	ID        string      `json:"id"`
	CallID    string      `json:"call_id"`
	Turn      int         `json:"turn"`
	Target    string      `json:"target"`
	Name      *string     `json:"name"`
	Status    ChildStatus `json:"status"`
	ItemID    *string     `json:"item_id"`
	StartedAt time.Time   `json:"started_at"`
	EndedAt   *time.Time  `json:"ended_at"`
}

// ChildTranscript is a child session as the read of a sub-agent's
// transcript presents it: the child as the session read's children list
// it, with its turns, oldest first.
type ChildTranscript struct {
	Child
	Turns []Turn `json:"turns"`
}

// Interaction is a tool call the policy asked a person to decide, as the
// interaction_required event and the session read present it: its id,
// minted when the answer stopped for it, by which a decision names the
// call alone; the call's id, the id the model issued for the session's
// own call and, for a child session's call, the parent's bound analysis
// call's id, a slash, and the id the child's model issued, such as
// call-1/call-2, which a decision may name too, unless another call the
// session waits on has the same, since the ids are the models'; the agent
// that asks, the child session's id, or null for the main agent; the
// tool's name; and the call's arguments, the JSON text of its arguments after the tool's normalizing
// step; and, for a sub-agent's call a person has decided whose sub-agent
// waits for a free slot to run it, as the session read alone lists it, the
// decision, approve or deny, absent for a call that waits on a person. The
// json tags are the scan contract.
type Interaction struct {
	ID        string  `json:"id"`
	CallID    string  `json:"call_id"`
	Agent     *string `json:"agent"`
	Name      string  `json:"name"`
	Arguments string  `json:"arguments"`
	Decision  string  `json:"decision,omitempty"`
}

// InteractionDecidedData is the data of ChatInteractionDecided: the
// session whose pending calls were decided, the id of the response that
// decided them, and each call's decision, in the order the session's
// pending calls list them. It never carries a call's arguments or a
// person's note.
type InteractionDecidedData struct {
	SessionID  string        `json:"session_id"`
	DecisionID string        `json:"decision_id"`
	Calls      []DecidedCall `json:"calls"`
}

// DecidedCall is one call's decision in [InteractionDecidedData]: its
// interaction's id, its tool, approve or deny, and the id of the allow
// rule an always approval wrote, absent otherwise.
type DecidedCall struct {
	InteractionID string `json:"interaction_id"`
	Tool          string `json:"tool"`
	Decision      string `json:"decision"`
	RuleID        string `json:"rule_id,omitempty"`
}

// QueuedMessage is a person's message to a session waiting for an answer
// to take it: its id, minted when it is queued, which the message route's
// 202 and the message_started event that announces its taking carry; its
// text; whether it interrupts the running answer, taken ahead of the
// answer's next model call rather than once the answer settles; and when
// it was queued. The json tags are the scan contract.
type QueuedMessage struct {
	ID        string    `json:"id"`
	Text      string    `json:"text"`
	Interrupt bool      `json:"interrupt"`
	QueuedAt  time.Time `json:"queued_at"`
}

// Rule is one tool rule as the rules read presents it: its id, minted
// when it is added; the context it is attached to, whose subtree's
// sessions it applies to; the tool it applies to; the argument it matches
// and the argument's values, both absent for a rule on every call of the
// tool; its effect, allow, deny, or ask; and when it was added.
type Rule struct {
	ID        string       `json:"id"`
	ContextID string       `json:"context_id"`
	Tool      string       `json:"tool"`
	Argument  string       `json:"argument,omitempty"`
	Values    []string     `json:"values,omitempty"`
	Effect    agent.Effect `json:"effect"`
	CreatedAt time.Time    `json:"created_at"`
}

// ToolInfo is one of the agent's tools as the tools read presents it:
// its name; its default, the effect of a call no rule decides; and its
// permission key, the argument an always approval allows by, absent when
// the tool declares none.
type ToolInfo struct {
	Name    string       `json:"name"`
	Default agent.Effect `json:"default"`
	Key     string       `json:"key,omitempty"`
}

// ToolList is the read of the agent's tools: Tools, each tool in the order
// the agent is given them.
type ToolList struct {
	Tools []ToolInfo `json:"tools"`
}

// ContextRules is the read of a context's rules: Rules, the rules attached
// to the context, in the order they were added; and Inherited, read-only,
// the rules attached to its ancestors, each naming its context, nearest
// ancestor first and, within one, in the order they were added. Each list
// is empty, never null, when it has no rule.
type ContextRules struct {
	Rules     []Rule `json:"rules"`
	Inherited []Rule `json:"inherited"`
}

// SessionData is the data of ChatSessionCreated and ChatSessionRenamed:
// the session's id, its context's, and its name, null when it has none.
type SessionData struct {
	ID        string  `json:"id"`
	ContextID string  `json:"context_id"`
	Name      *string `json:"name"`
}

// SessionDeletedData is the data of ChatSessionDeleted: the deleted
// session's id and its context's.
type SessionDeletedData struct {
	ID        string `json:"id"`
	ContextID string `json:"context_id"`
}

// InteractionRequiredData is the data of ChatInteractionRequired: the
// session a response goes to, and the calls that began to wait, the
// session's own or one sub-agent's, in the order the model made them.
type InteractionRequiredData struct {
	SessionID string         `json:"session_id"`
	Calls     []RequiredCall `json:"calls"`
}

// RequiredCall is one call of an [InteractionRequiredData]: its
// interaction's id, as ChatInteractionDecided names it, and its tool.
type RequiredCall struct {
	InteractionID string `json:"interaction_id"`
	Tool          string `json:"tool"`
}

// RuleData is the data of ChatRuleAdded and ChatRuleRemoved: the rule as
// the add stored it or as it stood when it was removed, under the read's
// field names, without its creation time.
type RuleData struct {
	ID        string       `json:"id"`
	ContextID string       `json:"context_id"`
	Tool      string       `json:"tool"`
	Argument  string       `json:"argument,omitempty"`
	Values    []string     `json:"values,omitempty"`
	Effect    agent.Effect `json:"effect"`
}

// TurnCommittedData is the data of ChatTurnCommitted: the session the
// turn belongs to; how long the model call took, in milliseconds; the
// tokens it counted; the served model, the root of the endpoint's
// /v1/models entry for the policy's Model, or the model the response
// reports when the entry has none or the list could not be read;
// the name of each tool it called, in call order, empty when it called
// none; its citations, as its turn_committed event carries them; and its
// answer text, cut at a character boundary to at most the policy's
// EventTextCap bytes, Truncated reporting whether it was cut.
type TurnCommittedData struct {
	SessionID string     `json:"session_id"`
	TookMS    int64      `json:"took_ms"`
	Usage     Usage      `json:"usage"`
	Model     string     `json:"model"`
	ToolCalls []string   `json:"tool_calls"`
	Citations []Citation `json:"citations"`
	Text      string     `json:"text"`
	Truncated bool       `json:"truncated"`
}

// Usage is the tokens a model call counted: its input, instructions
// included; its output, reasoning included; both together; the input
// served from the endpoint's cache; and the output spent reasoning. A
// count the endpoint does not report is 0.
type Usage struct {
	InputTokens     int `json:"input_tokens"`
	OutputTokens    int `json:"output_tokens"`
	TotalTokens     int `json:"total_tokens"`
	CachedTokens    int `json:"cached_tokens"`
	ReasoningTokens int `json:"reasoning_tokens"`
}

// Items is a list of go-ai protocol items, encoded as a JSON array in the
// shape of Open Responses' items: each an object whose type member names
// it, message, function_call, function_call_output, or reasoning, and each
// content part an object whose type member names it, input_text,
// input_image, go-ai:input_audio, output_text, refusal, or
// reasoning_text. It is how a turn's items are stored and how the read
// presents them. The session read alone adds two: a [SubagentResult], an
// object whose type member is subagent_result, and a [RedirectedMessage],
// a message with a to member. Its zero value, nil, encodes as an empty
// array.
type Items []protocol.Item

// SubagentResult is a sub-agent's result the service delivered to the main
// agent, as the session read presents it: Item, the stored item it was
// delivered in, a user message holding the result's JSON as the main agent
// received it; the sub-agent's id; its target context; the name of its
// analysis; its status; and, for a finished sub-agent, the analysis item it
// saved and its content, or, for one that stopped or failed, its error.
type SubagentResult struct {
	protocol.Item
	SubagentID string
	Target     string
	Name       string
	Status     ChildStatus
	ItemID     string
	Content    string
	Error      string
}

// RedirectedMessage is a person's message sent to a sub-agent that had
// ended, which the main agent took in its place, as the session read
// presents it: the person's message, its text without the service's note,
// and To, the id of the sub-agent it was sent to.
type RedirectedMessage struct {
	protocol.Message
	To string
}

type wireItem struct {
	Type             string          `json:"type"`
	ID               string          `json:"id,omitempty"`
	Status           protocol.Status `json:"status,omitempty"`
	Role             protocol.Role   `json:"role,omitempty"`
	Content          []wirePart      `json:"content,omitempty"`
	CallID           string          `json:"call_id,omitempty"`
	Name             string          `json:"name,omitempty"`
	Arguments        string          `json:"arguments,omitempty"`
	Output           json.RawMessage `json:"output,omitempty"`
	Summary          []wirePart      `json:"summary,omitempty"`
	EncryptedContent string          `json:"encrypted_content,omitempty"`
	To               string          `json:"to,omitempty"`
}

type wireResult struct {
	Type string `json:"type"`
	subagentResult
}

type wirePart struct {
	Type     string               `json:"type"`
	Text     string               `json:"text,omitempty"`
	ImageURL string               `json:"image_url,omitempty"`
	Detail   protocol.ImageDetail `json:"detail,omitempty"`
	Data     []byte               `json:"data,omitempty"`
	Format   protocol.AudioFormat `json:"format,omitempty"`
	Refusal  string               `json:"refusal,omitempty"`
}

const (
	typeMessage            = "message"
	typeFunctionCall       = "function_call"
	typeFunctionCallOutput = "function_call_output"
	typeReasoning          = "reasoning"
	typeSubagentResult     = "subagent_result"
	partInputText          = "input_text"
	partInputImage         = "input_image"
	partInputAudio         = "go-ai:input_audio"
	partOutputText         = "output_text"
	partRefusal            = "refusal"
	partReasoningText      = "reasoning_text"
	partSummaryText        = "summary_text"
)

// MarshalJSON encodes the items as a JSON array, an item of a type outside
// go-ai's closed set an error.
func (it Items) MarshalJSON() ([]byte, error) {
	out := make([]any, len(it))
	for i, item := range it {
		w, err := encodeItem(item)
		if err != nil {
			return nil, fmt.Errorf("chat: item %d: %w", i, err)
		}
		out[i] = w
	}
	return json.Marshal(out)
}

// UnmarshalJSON decodes a JSON array of items, an unknown item or part
// type an error.
func (it *Items) UnmarshalJSON(data []byte) error {
	var in []json.RawMessage
	if err := json.Unmarshal(data, &in); err != nil {
		return err
	}
	out := make(Items, len(in))
	for i, raw := range in {
		item, err := decodeRaw(raw)
		if err != nil {
			return fmt.Errorf("chat: item %d: %w", i, err)
		}
		out[i] = item
	}
	*it = out
	return nil
}

// Scan reads the items from their stored JSON array.
func (it *Items) Scan(src any) error {
	switch v := src.(type) {
	case []byte:
		return it.UnmarshalJSON(v)
	case string:
		return it.UnmarshalJSON([]byte(v))
	}
	return fmt.Errorf("chat: cannot scan %T into items", src)
}

func encodeItem(item protocol.Item) (any, error) {
	switch v := item.(type) {
	case SubagentResult:
		return wireResult{
			Type: typeSubagentResult, SubagentID: v.SubagentID, Target: v.Target, Name: v.Name,
			Status: v.Status, ItemID: v.ItemID, Content: v.Content, Error: v.Error,
		}, nil
	case RedirectedMessage:
		content, err := encodeParts(v.Content)
		if err != nil {
			return wireItem{}, err
		}
		return wireItem{Type: typeMessage, ID: v.ID, Status: v.Status, Role: v.Role, Content: content, To: v.To}, nil
	case protocol.Message:
		content, err := encodeParts(v.Content)
		if err != nil {
			return wireItem{}, err
		}
		return wireItem{Type: typeMessage, ID: v.ID, Status: v.Status, Role: v.Role, Content: content}, nil
	case protocol.FunctionCall:
		return wireItem{Type: typeFunctionCall, ID: v.ID, Status: v.Status, CallID: v.CallID, Name: v.Name, Arguments: v.Arguments}, nil
	case protocol.FunctionCallOutput:
		output, err := encodeOutput(v)
		if err != nil {
			return wireItem{}, err
		}
		return wireItem{Type: typeFunctionCallOutput, ID: v.ID, Status: v.Status, CallID: v.CallID, Output: output}, nil
	case protocol.Reasoning:
		w := wireItem{Type: typeReasoning, ID: v.ID, Status: v.Status, EncryptedContent: v.EncryptedContent}
		for _, p := range v.Content {
			w.Content = append(w.Content, wirePart{Type: partReasoningText, Text: p.Text})
		}
		for _, p := range v.Summary {
			w.Summary = append(w.Summary, wirePart{Type: partSummaryText, Text: p.Text})
		}
		return w, nil
	}
	return wireItem{}, fmt.Errorf("unknown item %T", item)
}

func encodeOutput(o protocol.FunctionCallOutput) (json.RawMessage, error) {
	if len(o.OutputParts) == 0 {
		return json.Marshal(o.Output)
	}
	parts, err := encodeParts(o.OutputParts)
	if err != nil {
		return nil, err
	}
	return json.Marshal(parts)
}

func encodeParts(parts []protocol.ContentPart) ([]wirePart, error) {
	out := make([]wirePart, len(parts))
	for i, part := range parts {
		switch v := part.(type) {
		case protocol.InputText:
			out[i] = wirePart{Type: partInputText, Text: v.Text}
		case protocol.InputImage:
			out[i] = wirePart{Type: partInputImage, ImageURL: v.ImageURL, Detail: v.Detail}
		case protocol.InputAudio:
			out[i] = wirePart{Type: partInputAudio, Data: v.Data, Format: v.Format}
		case protocol.OutputText:
			out[i] = wirePart{Type: partOutputText, Text: v.Text}
		case protocol.Refusal:
			out[i] = wirePart{Type: partRefusal, Refusal: v.Refusal}
		case protocol.ReasoningText:
			out[i] = wirePart{Type: partReasoningText, Text: v.Text}
		default:
			return nil, fmt.Errorf("content part %d: unknown part %T", i, part)
		}
	}
	return out, nil
}

func decodeRaw(raw json.RawMessage) (protocol.Item, error) {
	var kind struct {
		Type string `json:"type"`
	}
	if err := json.Unmarshal(raw, &kind); err != nil {
		return nil, err
	}
	if kind.Type == typeSubagentResult {
		var r wireResult
		if err := json.Unmarshal(raw, &r); err != nil {
			return nil, err
		}
		return r.presented(userText(r.encode())), nil
	}
	var w wireItem
	if err := json.Unmarshal(raw, &w); err != nil {
		return nil, err
	}
	return decodeItem(w)
}

func decodeItem(w wireItem) (protocol.Item, error) {
	switch w.Type {
	case typeMessage:
		content, err := decodeParts(w.Content)
		if err != nil {
			return nil, err
		}
		m := protocol.Message{ID: w.ID, Status: w.Status, Role: w.Role, Content: content}
		if w.To != "" {
			return RedirectedMessage{Message: m, To: w.To}, nil
		}
		return m, nil
	case typeFunctionCall:
		return protocol.FunctionCall{ID: w.ID, Status: w.Status, CallID: w.CallID, Name: w.Name, Arguments: w.Arguments}, nil
	case typeFunctionCallOutput:
		o := protocol.FunctionCallOutput{ID: w.ID, Status: w.Status, CallID: w.CallID}
		if err := decodeOutput(w.Output, &o); err != nil {
			return nil, err
		}
		return o, nil
	case typeReasoning:
		r := protocol.Reasoning{ID: w.ID, Status: w.Status, EncryptedContent: w.EncryptedContent}
		for i, p := range w.Content {
			if p.Type != partReasoningText {
				return nil, fmt.Errorf("reasoning content part %d: type %q is not %s", i, p.Type, partReasoningText)
			}
			r.Content = append(r.Content, protocol.ReasoningText{Text: p.Text})
		}
		for i, p := range w.Summary {
			if p.Type != partSummaryText {
				return nil, fmt.Errorf("reasoning summary part %d: type %q is not %s", i, p.Type, partSummaryText)
			}
			r.Summary = append(r.Summary, protocol.SummaryText{Text: p.Text})
		}
		return r, nil
	}
	return nil, fmt.Errorf("unknown item type %q", w.Type)
}

func decodeOutput(raw json.RawMessage, o *protocol.FunctionCallOutput) error {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 {
		return nil
	}
	if raw[0] != '[' {
		return json.Unmarshal(raw, &o.Output)
	}
	var parts []wirePart
	if err := json.Unmarshal(raw, &parts); err != nil {
		return err
	}
	decoded, err := decodeParts(parts)
	if err != nil {
		return err
	}
	o.OutputParts = decoded
	return nil
}

func decodeParts(parts []wirePart) ([]protocol.ContentPart, error) {
	out := make([]protocol.ContentPart, len(parts))
	for i, p := range parts {
		switch p.Type {
		case partInputText:
			out[i] = protocol.InputText{Text: p.Text}
		case partInputImage:
			out[i] = protocol.InputImage{ImageURL: p.ImageURL, Detail: p.Detail}
		case partInputAudio:
			out[i] = protocol.InputAudio{Data: p.Data, Format: p.Format}
		case partOutputText:
			out[i] = protocol.OutputText{Text: p.Text}
		case partRefusal:
			out[i] = protocol.Refusal{Refusal: p.Refusal}
		case partReasoningText:
			out[i] = protocol.ReasoningText{Text: p.Text}
		default:
			return nil, fmt.Errorf("content part %d: unknown part type %q", i, p.Type)
		}
	}
	return out, nil
}
