package items

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"time"
	"uuid"
)

// Type is an item's own type, fixed at its creation. It is named type on
// the wire because kind is docproc's.
type Type string

const (
	// TypeFile is an item a completed upload created.
	TypeFile Type = "file"
	// TypeRecord is an item a posted JSON record created.
	TypeRecord Type = "record"
	// TypeAnalysis is an item a caller created from content it derived,
	// a saved chat answer, an extraction, or a bound analysis, with the
	// origin it came from.
	TypeAnalysis Type = "analysis"
)

// Item is one item as the read presents it: a named entry over the blob its
// SHA-256 names. Route and Kind are docproc's route package's output for
// the item's whole content, verbatim; Kind is nil when no signature names
// one. Duration, in seconds, is nil until the content's ingest completes
// with one, or for content without one. Ingest is the state of the
// content's ingest under the configured processing profile: pending,
// running, completed, incomplete, failed, or cancelled, pending when ingest
// has recorded none or is off; the reads, the creates, and the covered read
// carry it, and the covered set a search scopes to leaves it empty. Origin
// is an analysis's origin, which the read by id alone presents, and is nil
// for every other read and every other type. Contexts are the ids of the
// explicit contexts the item is placed in by reference, the earliest
// reference first, empty for an item placed in none; every read and every
// create carries them, read in the item's own query. The json tags are the
// scan contract: the read's columns carry the same names, and Ingest and
// Origin come from reads of their own.
type Item struct {
	ID        string     `json:"id"`
	Type      Type       `json:"type"`
	Name      string     `json:"name"`
	MediaType string     `json:"media_type"`
	SHA256    string     `json:"sha256"`
	Size      int64      `json:"size"`
	Route     string     `json:"route"`
	Kind      *string    `json:"kind"`
	Duration  *float64   `json:"duration"`
	CreatedAt time.Time  `json:"created_at"`
	Contexts  Placements `json:"contexts"`
	Ingest    string     `json:"ingest,omitempty"`
	Origin    *Origin    `json:"origin,omitempty"`
}

// Placements is an item's contexts: the ids of the explicit contexts it is
// placed in, in the read's order.
type Placements []string

// Scan reads the placements from the JSON array the read aggregates.
func (p *Placements) Scan(src any) error {
	switch v := src.(type) {
	case []byte:
		return json.Unmarshal(v, (*[]string)(p))
	case string:
		return json.Unmarshal([]byte(v), (*[]string)(p))
	}
	return fmt.Errorf("items: cannot scan %T into an item's contexts", src)
}

// Origin is where an analysis came from: the context and the chat session
// it was made in, the model that served it, and the citations its content
// carries. A saved answer is the answer of one turn of the session, and
// keeps the turn's number, the person's messages it answered, and the
// system prompt; an extraction keeps no turn, and keeps its instruction
// and the JSON Schema its output follows; a bound analysis, a sub-agent's
// answer over another context, keeps no turn or schema, and keeps the
// target context it ran over, its instruction, the system prompt, the
// approval that let it run, absent when a stored rule allowed it, and its
// sub-agent's child session; a resumed sub-agent's answer also keeps the
// analysis it continues, the child's analysis before the resume, absent
// when the child had saved none. The contexts, sessions, and cited items
// are plain values: deleting any of them leaves the origin whole.
type Origin struct {
	ContextID         string          `json:"context_id"`
	SessionID         string          `json:"session_id"`
	TargetContextID   string          `json:"target_context_id,omitempty"`
	TurnSeq           *int            `json:"turn_seq,omitempty"`
	Model             string          `json:"model"`
	SystemPrompt      *string         `json:"system_prompt,omitempty"`
	Messages          []string        `json:"messages,omitempty"`
	Instruction       *string         `json:"instruction,omitempty"`
	Schema            json.RawMessage `json:"schema,omitempty"`
	Citations         []Citation      `json:"citations"`
	Approval          *Approval       `json:"approval,omitempty"`
	SubagentSessionID string          `json:"subagent_session_id,omitempty"`
	Continues         string          `json:"continues,omitempty"`
}

// Approval is the facts of the person's approval that let a bound analysis
// run: the id of the response that decided it, when it was decided, and
// the id of the request that carried it, absent when the request had
// none. An approval names no approver until requests carry an identity.
type Approval struct {
	DecisionID string    `json:"decision_id"`
	DecidedAt  time.Time `json:"decided_at"`
	RequestID  string    `json:"request_id,omitempty"`
}

// Citation is one handle an analysis's content cites, in the chat
// citations' shape: the handle and the occurrences it stands for.
type Citation struct {
	Handle      string       `json:"handle"`
	Occurrences []Occurrence `json:"occurrences"`
}

// Occurrence is one place a cited text occurs: the item, the kind of the
// source its chunk comes from, the chunk's key, and its span.
type Occurrence struct {
	ItemID string   `json:"item_id"`
	Source string   `json:"source"`
	Chunk  ChunkKey `json:"chunk"`
	Span   Span     `json:"span"`
}

// ChunkKey is a chunk's key: its source text's SHA-256, its chunker, and
// its index in that text.
type ChunkKey struct {
	SourceTextSHA256 string `json:"source_text_sha256"`
	Chunker          int    `json:"chunker"`
	Index            int    `json:"index"`
}

// Span is a chunk's span as byte offsets [Start, End) into its source
// text.
type Span struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

// CreateFile is the file create command's input: what an upload's
// completion kept of it. UploadID is the upload's id, on which the
// command is idempotent; Name and MediaType are the file name and media
// type its creation carried; SHA256 is its whole content's SHA-256 in
// lowercase hex; and Size is its length in bytes.
type CreateFile struct {
	UploadID  string
	Name      string
	MediaType string
	SHA256    string
	Size      int64
}

// CreateRecord is the record create command's input: Name, the name the
// posted record carried, which must not be empty.
type CreateRecord struct {
	Name string
}

// Validate rejects an empty name.
func (c CreateRecord) Validate() error {
	if c.Name == "" {
		return fmt.Errorf("%w: name must not be empty", ErrValidation)
	}
	return nil
}

// CreateAnalysis is the analysis create command's input: Name and
// MediaType, the name and media type the caller gives its content, and
// Origin, where the content came from. A saved answer's origin names its
// turn, at least one message, and the system prompt, and no instruction
// or schema; an extraction's names no turn, message, or system prompt,
// and names its instruction and schema; a bound analysis's names its
// target, its instruction, and the system prompt, no turn, message, or
// schema, its approval when one let it run, and its sub-agent's child
// session and the analysis it continues when it has them. Only a bound
// analysis names a target, an approval, a sub-agent, or an analysis it
// continues. A bound analysis is placed in its
// target, the others in their context.
type CreateAnalysis struct {
	Name      string
	MediaType string
	Origin    Origin
}

// Validate rejects an empty name or media type, a context or session id
// that is not a UUID, an empty model, and an origin that is not a saved
// answer's, an extraction's, or a bound analysis's: a turn number below 1,
// a saved answer without messages or a system prompt, or with an
// instruction or schema; an extraction with messages or a system prompt,
// without an instruction, or whose schema is not a JSON object; a bound
// analysis whose target is not a UUID, with a turn, messages, or a schema,
// without an instruction or a system prompt, whose approval's decision
// id is not a UUID or whose decision time is zero, whose sub-agent or
// continued analysis is not a UUID, or that continues an analysis without
// naming its sub-agent; and an approval, a sub-agent, or a continued
// analysis on any other origin.
func (c CreateAnalysis) Validate() error {
	var errs []error
	if c.Name == "" {
		errs = append(errs, fmt.Errorf("%w: name must not be empty", ErrValidation))
	}
	if c.MediaType == "" {
		errs = append(errs, fmt.Errorf("%w: media type must not be empty", ErrValidation))
	}
	o := c.Origin
	if _, err := uuid.Parse(o.ContextID); err != nil {
		errs = append(errs, fmt.Errorf("%w: context id must be a UUID", ErrValidation))
	}
	if _, err := uuid.Parse(o.SessionID); err != nil {
		errs = append(errs, fmt.Errorf("%w: session id must be a UUID", ErrValidation))
	}
	if o.Model == "" {
		errs = append(errs, fmt.Errorf("%w: model must not be empty", ErrValidation))
	}
	if o.TargetContextID != "" {
		return errors.Join(append(errs, o.validateBound()...)...)
	}
	if o.Approval != nil {
		errs = append(errs, fmt.Errorf("%w: only a bound analysis's origin names an approval", ErrValidation))
	}
	if o.SubagentSessionID != "" || o.Continues != "" {
		errs = append(errs, fmt.Errorf("%w: only a bound analysis's origin names a sub-agent or an analysis it continues", ErrValidation))
	}
	if o.TurnSeq != nil {
		if *o.TurnSeq < 1 {
			errs = append(errs, fmt.Errorf("%w: turn seq must be at least 1", ErrValidation))
		}
		if len(o.Messages) == 0 || o.SystemPrompt == nil {
			errs = append(errs, fmt.Errorf("%w: a saved answer's origin names its messages and system prompt", ErrValidation))
		}
		if o.Instruction != nil || o.Schema != nil {
			errs = append(errs, fmt.Errorf("%w: a saved answer's origin names no instruction or schema", ErrValidation))
		}
		return errors.Join(errs...)
	}
	if o.Messages != nil || o.SystemPrompt != nil {
		errs = append(errs, fmt.Errorf("%w: an extraction's origin names no messages or system prompt", ErrValidation))
	}
	if o.Instruction == nil || *o.Instruction == "" {
		errs = append(errs, fmt.Errorf("%w: an extraction's origin names its instruction", ErrValidation))
	}
	var schema map[string]any
	if err := json.Unmarshal(o.Schema, &schema); err != nil || schema == nil {
		errs = append(errs, fmt.Errorf("%w: an extraction's schema must be a JSON object", ErrValidation))
	}
	return errors.Join(errs...)
}

func (o Origin) validateBound() []error {
	var errs []error
	if _, err := uuid.Parse(o.TargetContextID); err != nil {
		errs = append(errs, fmt.Errorf("%w: target context id must be a UUID", ErrValidation))
	}
	if o.TurnSeq != nil || o.Messages != nil || o.Schema != nil {
		errs = append(errs, fmt.Errorf("%w: a bound analysis's origin names no turn, messages, or schema", ErrValidation))
	}
	if o.Instruction == nil || *o.Instruction == "" || o.SystemPrompt == nil {
		errs = append(errs, fmt.Errorf("%w: a bound analysis's origin names its instruction and system prompt", ErrValidation))
	}
	if a := o.Approval; a != nil {
		if _, err := uuid.Parse(a.DecisionID); err != nil {
			errs = append(errs, fmt.Errorf("%w: an approval's decision id must be a UUID", ErrValidation))
		}
		if a.DecidedAt.IsZero() {
			errs = append(errs, fmt.Errorf("%w: an approval names its decision time", ErrValidation))
		}
	}
	if o.SubagentSessionID != "" {
		if _, err := uuid.Parse(o.SubagentSessionID); err != nil {
			errs = append(errs, fmt.Errorf("%w: subagent session id must be a UUID", ErrValidation))
		}
	}
	if o.Continues != "" {
		if _, err := uuid.Parse(o.Continues); err != nil {
			errs = append(errs, fmt.Errorf("%w: the continued analysis's id must be a UUID", ErrValidation))
		}
		if o.SubagentSessionID == "" {
			errs = append(errs, fmt.Errorf("%w: an analysis that continues another names its sub-agent", ErrValidation))
		}
	}
	return errs
}

func (o Origin) home() string {
	if o.TargetContextID != "" {
		return o.TargetContextID
	}
	return o.ContextID
}

const (
	recordMediaType = "application/json"
	octetStream     = "application/octet-stream"
)

var hexSHA256 = regexp.MustCompile(`^[0-9a-f]{64}$`)

// Validate rejects an empty upload id, an empty media type, a SHA-256
// that is not 64 lowercase hex digits, and a negative size.
func (c CreateFile) Validate() error {
	var errs []error
	if c.UploadID == "" {
		errs = append(errs, fmt.Errorf("%w: upload id must not be empty", ErrValidation))
	}
	if c.MediaType == "" {
		errs = append(errs, fmt.Errorf("%w: media type must not be empty", ErrValidation))
	}
	if !hexSHA256.MatchString(c.SHA256) {
		errs = append(errs, fmt.Errorf("%w: sha256 must be 64 lowercase hex digits", ErrValidation))
	}
	if c.Size < 0 {
		errs = append(errs, fmt.Errorf("%w: size must not be negative", ErrValidation))
	}
	return errors.Join(errs...)
}
