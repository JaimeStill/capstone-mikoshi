package chat

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"unicode/utf8"
	"uuid"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/query"

	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const (
	searchTool   = "search"
	listTool     = "list"
	readTool     = "read"
	extractTool  = "extract"
	saveTool     = "save_analysis"
	subagentTool = "start_subagent"
	relayTool    = "relay_to_subagent"
	stopTool     = "stop_subagent"
	subagentKey  = "target"
	handlePrefix = "h"
)

const searchDescription = `Search the text of the items in this chat's context, lexically and by meaning, and return the best matching passages, best first. Each hit carries a handle, such as h1, its text, and its occurrences: the item it occurs in, the kind of source its text comes from, the chunk's key, and its span. Cite a passage by its handle. Narrow the search with filters: a field of the item (type, kind, route, duration, or created_at) or source, the kind of source a passage comes from (output, metadata, vision, or transcript).`

const searchParameters = `{
  "type": "object",
  "properties": {
    "query": {"type": "string", "description": "The text to search for."},
    "size": {"type": "integer", "minimum": 1, "description": "The number of hits to return; the search's default when absent."},
    "filters": {
      "type": "array",
      "description": "Conditions every hit meets.",
      "items": {
        "type": "object",
        "properties": {
          "field": {"type": "string", "enum": ["type", "kind", "route", "duration", "created_at", "source"]},
          "op": {"type": "string", "enum": ["eq", "ne", "gt", "ge", "lt", "le", "like", "null", "notnull", "in"]},
          "value": {"description": "The value compared: a string or a number; for in, a non-empty array of them; none for null and notnull.", "type": ["string", "number", "array"], "items": {"type": ["string", "number"]}}
        },
        "required": ["field", "op"],
        "additionalProperties": false
      }
    }
  },
  "required": ["query"],
  "additionalProperties": false
}`

const listDescription = `List the items in this chat's context, a page at a time, in the order they were created: each item's id, type, name, media type, size, route, kind, duration, and creation time. Pass the next cursor a page returns to read the page after it.`

const listParameters = `{
  "type": "object",
  "properties": {
    "cursor": {"type": "string", "description": "The next cursor of the page before; absent for the first page."},
    "size": {"type": "integer", "minimum": 1, "description": "The number of items to return; the default when absent."}
  },
  "additionalProperties": false
}`

const readDescription = `Read one item of this chat's context: its metadata and the text of its chunks, in order, up to a cap; the output says when the text was cut at the cap. Each chunk carries a handle, such as h4, its source kind, its key, its span, and its text. Cite a chunk by its handle. An item that has not been ingested has no chunks.`

const readParameters = `{
  "type": "object",
  "properties": {
    "item_id": {"type": "string", "format": "uuid", "description": "The id of the item, as list or search returns it."}
  },
  "required": ["item_id"],
  "additionalProperties": false
}`

const extractDescription = `Extract structured data from items of this chat's context: the model reads the text of each item's chunks, in chunk order and in the order the items are given, up to a cap on the text in all, follows the instruction, and answers with one JSON object the schema describes, held to it exactly. The object is saved at once as an analysis item, application/json, under the name given, and the output is the new item's id and its JSON content; the output says when the text was cut at the cap. Write the schema in the strict subset: an object whose properties are all listed in required, with additionalProperties false at every level. Only ingested items have chunks; an item without them is refused.`

const extractParameters = `{
  "type": "object",
  "properties": {
    "name": {"type": "string", "description": "The name of the analysis item the extraction saves, such as dates.json."},
    "instruction": {"type": "string", "description": "What to extract from the items' text."},
    "schema": {"type": "object", "description": "The JSON Schema of the object the extraction answers with; its type is object."},
    "item_ids": {"type": "array", "minItems": 1, "items": {"type": "string", "format": "uuid"}, "description": "The ids of the items to read, as list or search returns them, in the order to read them."}
  },
  "required": ["name", "instruction", "schema", "item_ids"],
  "additionalProperties": false
}`

const saveDescription = `Save Markdown you write as an analysis item in this chat's context, text/markdown, under the name given. Call it when the person asks to save or keep an answer, a summary, or notes. The content is Markdown and may cite the passages it draws on by the handles search and read returned in this session, as [h3] or [h3, h5]; the analysis keeps each cited handle's occurrences. The analysis records this turn as a saved answer does: the session, the turn's number, the person's messages it answers, the system prompt, and the model. Without a name, it is named answer-N.md, N the turn's number. The output is the new item's id and its name.`

const saveParameters = `{
  "type": "object",
  "properties": {
    "name": {"type": "string", "description": "The name of the analysis item, such as harbor-summary.md; answer-N.md when empty."},
    "content": {"type": "string", "description": "The Markdown to save, citing passages by handle, as [h3]."}
  },
  "required": ["content"],
  "additionalProperties": false
}`

// Tools returns the agent tools a session's agent calls, bound to the
// context with the given id and the session with the given id: search, the
// search service's search of the context's covered items; list, a page of
// those items; read, one of those items' metadata and its chunk texts in
// chunk order, at most the policy's ReadTextCap bytes of text; history, a
// page of the events the history [New] took holds after its latest
// mikoshi.database.reset whose subject is a context of the context's
// subtree or an item the context covers, as they stand at the call, the
// SHA-256 of such an item's content for a content event of the ingest
// package, a session of one of those contexts for a ChatInteractionDecided,
// or, for a ContextDeleted or an ItemDeleted, a context or item that
// entered the scope after the reset, newest first, each with its stream
// sequence, type, subject, time, and data, a ChatTurnCommitted's without
// its text and truncated members, its next cursor the sequence of the
// page's oldest event and its size bounded by the policy's Reads, which
// also refuses until before since and a cursor at or before the reset;
// extract, [Service.Extract] over those items, its origin naming the
// session, which saves an analysis while it runs and outputs the new item's
// id and its JSON content; save_analysis, which saves the Markdown content
// it is given, byte for byte, as an analysis, text/markdown, in the
// context, under the name given, or answer-<seq>.md when it is empty, and
// outputs the new item's id and name, its origin a saved answer's, as
// [Service.SaveAnswer] gives it, for the calling turn: the session's latest
// turn holding the call while no output answers it, the turn a person
// decided it in, or, when none does, one past the session's last turn, the
// turn the running model call commits in, its messages those the answer
// took ahead of that call and its model the one that call's response
// reports, and its citations the content's handles resolved over the
// session's items through that turn; and start_subagent, which takes a
// target context by id or by path from the root, normalized to its id
// before the policy check, its permission key, and defaults to ask, and
// which runs only within an [Answer], starting its sub-agent in a child
// session over the target and answering at once with the sub-agent's id;
// relay_to_subagent, which takes a sub-agent's id and a text and, within an
// [Answer], queues the text for a running sub-agent or resumes one that
// finished, stopped, or failed; and stop_subagent, which takes a
// sub-agent's id and, within an [Answer], cancels the running sub-agent.
// The others default to allow and declare no permission key, so a call no
// rule decides runs without approval. Each refuses malformed or missing
// arguments, an argument the tool does not take, and an item outside the
// context with an error, and a failed read of what it reads is its error,
// which the agent loop sends the model as the call's output; extract also
// refuses, saving nothing, an item with no chunks and model output that is
// not a JSON object, and save_analysis content that is empty or only white
// space and a name the items service refuses.
//
// Each search hit and each read chunk in a tool's output carries a handle,
// h followed by a number, numbered past the highest handle in prior, the
// session's items, and counting up across the tools' calls, so a handle
// is unique within the session. [Handles] resolves the handles in a
// session's items to their occurrences.
func (s *Service) Tools(contextID, sessionID string, prior []protocol.Item) []agent.Tool {
	return s.bind(contextID, sessionID, prior, nil).tools()
}

func (s *Service) bind(contextID, sessionID string, prior []protocol.Item, answer *Answer) *binding {
	b := &binding{service: s, contextID: contextID, sessionID: sessionID, answer: answer}
	for h := range Handles(prior) {
		if n, ok := handleNumber(h); ok && n > b.last.Load() {
			b.last.Store(n)
		}
	}
	return b
}

func (b *binding) reading() []agent.Tool {
	return []agent.Tool{
		{Name: searchTool, Description: searchDescription, Parameters: jsontext.Value(searchParameters), Run: b.search, Default: agent.Allow},
		{Name: listTool, Description: listDescription, Parameters: jsontext.Value(listParameters), Run: b.list, Default: agent.Allow},
		{Name: readTool, Description: readDescription, Parameters: jsontext.Value(readParameters), Run: b.read, Default: agent.Allow},
		{Name: historyTool, Description: historyDescription, Parameters: jsontext.Value(historyParameters), Run: b.history, Default: agent.Allow},
	}
}

func (b *binding) tools() []agent.Tool {
	return append(b.reading(),
		agent.Tool{Name: extractTool, Description: extractDescription, Parameters: jsontext.Value(extractParameters), Run: b.extract, Default: agent.Allow},
		agent.Tool{Name: saveTool, Description: saveDescription, Parameters: jsontext.Value(saveParameters), Run: b.save, Default: agent.Allow},
		agent.Tool{
			Name: subagentTool, Description: subagentDescription, Parameters: jsontext.Value(subagentParameters),
			Run: b.analyze, Key: subagentKey, Normalize: b.target, Default: agent.Ask,
		},
		agent.Tool{Name: relayTool, Description: relayDescription, Parameters: jsontext.Value(relayParameters), Run: b.relay, Default: agent.Allow},
		agent.Tool{Name: stopTool, Description: stopDescription, Parameters: jsontext.Value(stopParameters), Run: b.stop, Default: agent.Allow},
	)
}

// Handles returns the handles the search and read tools' outputs among a
// session's items carry, each mapped to its occurrences: a search hit's
// handle to the hit's occurrences, a read chunk's handle to the one
// occurrence of the item it was read from, its source kind, chunk key, and
// span. A tool is known by the name of the function call an output
// answers, each call ahead of its output in the session. An error output,
// or one that is not a tool's JSON, carries no handle.
func Handles(session []protocol.Item) map[string][]search.Occurrence {
	names := map[string]string{}
	out := map[string][]search.Occurrence{}
	for _, item := range session {
		switch v := item.(type) {
		case protocol.FunctionCall:
			names[v.CallID] = v.Name
		case protocol.FunctionCallOutput:
			switch names[v.CallID] {
			case searchTool:
				var o searchOutput
				if json.Unmarshal([]byte(v.Output), &o) != nil {
					continue
				}
				for _, h := range o.Hits {
					if h.Handle != "" {
						out[h.Handle] = h.Occurrences
					}
				}
			case readTool:
				var o readOutput
				if json.Unmarshal([]byte(v.Output), &o) != nil {
					continue
				}
				for _, c := range o.Chunks {
					if c.Handle != "" {
						out[c.Handle] = []search.Occurrence{{ItemID: o.Item.ID, Source: c.Source, Chunk: c.Chunk, Span: c.Span}}
					}
				}
			}
		}
	}
	return out
}

func handleNumber(h string) (int64, bool) {
	digits, ok := strings.CutPrefix(h, handlePrefix)
	if !ok {
		return 0, false
	}
	n, err := strconv.ParseInt(digits, 10, 64)
	return n, err == nil && n > 0
}

type binding struct {
	service   *Service
	contextID string
	sessionID string
	answer    *Answer
	last      atomic.Int64
}

func (b *binding) handle() string {
	return handlePrefix + strconv.FormatInt(b.last.Add(1), 10)
}

func decodeArgs(tool string, args jsontext.Value, v any) error {
	if len(args) == 0 {
		args = jsontext.Value("{}")
	}
	if err := json.Unmarshal(args, v, json.RejectUnknownMembers(true)); err != nil {
		return fmt.Errorf("%s: the arguments must be a JSON object of the parameters the tool declares: %w", tool, err)
	}
	return nil
}

type searchArgs struct {
	Query   string      `json:"query"`
	Size    int         `json:"size"`
	Filters []filterArg `json:"filters"`
}

type filterArg struct {
	Field string         `json:"field"`
	Op    string         `json:"op"`
	Value jsontext.Value `json:"value"`
}

type searchOutput struct {
	Hits []hitOutput `json:"hits"`
}

type hitOutput struct {
	Handle      string              `json:"handle"`
	Text        string              `json:"text"`
	Occurrences []search.Occurrence `json:"occurrences"`
}

func (b *binding) search(ctx context.Context, args jsontext.Value) (string, error) {
	var a searchArgs
	if err := decodeArgs(searchTool, args, &a); err != nil {
		return "", err
	}
	if strings.TrimSpace(a.Query) == "" {
		return "", errors.New("search: query is required and must not be empty")
	}
	if a.Size < 0 {
		return "", errors.New("search: size must be positive")
	}
	r := search.Request{Context: b.contextID, Query: a.Query, Size: a.Size}
	for i, f := range a.Filters {
		filter, err := f.filter()
		if err != nil {
			return "", fmt.Errorf("search: filters[%d]: %w", i, err)
		}
		r.Filters = append(r.Filters, filter)
	}
	result, err := b.service.finder.Search(ctx, r)
	if err != nil {
		return "", fmt.Errorf("search: %w", err)
	}
	out := searchOutput{Hits: make([]hitOutput, len(result.Hits))}
	for i, h := range result.Hits {
		out.Hits[i] = hitOutput{Handle: b.handle(), Text: h.Text, Occurrences: h.Occurrences}
	}
	return encode(out)
}

func (f filterArg) filter() (query.Filter, error) {
	if f.Field == "" {
		return query.Filter{}, errors.New("field is required")
	}
	if f.Op == "" {
		return query.Filter{}, errors.New("op is required")
	}
	filter := query.Filter{Field: f.Field, Op: query.Op(f.Op)}
	switch filter.Op {
	case query.OpIsNull, query.OpIsNotNull:
		if len(f.Value) != 0 && f.Value.Kind() != 'n' {
			return query.Filter{}, fmt.Errorf("op %q takes no value", f.Op)
		}
		return filter, nil
	case query.OpIn:
		var list []jsontext.Value
		if len(f.Value) == 0 || json.Unmarshal(f.Value, &list) != nil || len(list) == 0 {
			return query.Filter{}, errors.New(`op "in" takes a non-empty array of strings or numbers`)
		}
		values := make([]any, len(list))
		for i, v := range list {
			s, ok := scalar(v)
			if !ok {
				return query.Filter{}, fmt.Errorf(`op "in" takes strings or numbers, and value %d is %s`, i, v)
			}
			values[i] = s
		}
		filter.Value = values
		return filter, nil
	}
	s, ok := scalar(f.Value)
	if !ok {
		return query.Filter{}, fmt.Errorf("op %q takes one value, a string or a number", f.Op)
	}
	filter.Value = s
	return filter, nil
}

func scalar(v jsontext.Value) (string, bool) {
	if len(v) == 0 {
		return "", false
	}
	switch v.Kind() {
	case '"':
		var s string
		return s, json.Unmarshal(v, &s) == nil
	case '0':
		return string(v), true
	}
	return "", false
}

type listArgs struct {
	Cursor string `json:"cursor"`
	Size   int    `json:"size"`
}

type listOutput struct {
	Items []items.Item `json:"items"`
	More  bool         `json:"more"`
	Next  string       `json:"next,omitempty"`
	Total *int         `json:"total,omitempty"`
}

func (b *binding) list(ctx context.Context, args jsontext.Value) (string, error) {
	var a listArgs
	if err := decodeArgs(listTool, args, &a); err != nil {
		return "", err
	}
	limits := b.service.policy.Reads
	size := a.Size
	switch {
	case size == 0:
		size = limits.DefaultSize
	case size < 0 || size > limits.MaxSize:
		return "", fmt.Errorf("list: size must be between 1 and %d", limits.MaxSize)
	}
	q := web.Query{Size: size, Cursor: a.Cursor}
	if a.Cursor == "" {
		q.Page = 1
	}
	page, paging, err := b.service.scope.Covered(ctx, b.contextID, q)
	if errors.Is(err, query.ErrDirectives) {
		return "", fmt.Errorf("list: the cursor is not one a page of this list returned: %w", err)
	}
	if err != nil {
		return "", fmt.Errorf("list: %w", err)
	}
	if page == nil {
		page = []items.Item{}
	}
	return encode(listOutput{Items: page, More: paging.More, Next: paging.Next, Total: paging.Total})
}

type readArgs struct {
	ItemID string `json:"item_id"`
}

type readOutput struct {
	Item      items.Item    `json:"item"`
	Chunks    []chunkOutput `json:"chunks"`
	Truncated bool          `json:"truncated,omitzero"`
	Note      string        `json:"note,omitempty"`
}

type chunkOutput struct {
	Handle string          `json:"handle"`
	Source string          `json:"source"`
	Chunk  search.ChunkKey `json:"chunk"`
	Span   search.Span     `json:"span"`
	Text   string          `json:"text"`
}

func (b *binding) read(ctx context.Context, args jsontext.Value) (string, error) {
	var a readArgs
	if err := decodeArgs(readTool, args, &a); err != nil {
		return "", err
	}
	if a.ItemID == "" {
		return "", errors.New("read: item_id is required")
	}
	if _, err := uuid.Parse(a.ItemID); err != nil {
		return "", errors.New("read: item_id must be a UUID, an item's id as list or search returns it")
	}
	covered, err := b.service.scope.Scope(ctx, b.contextID, nil)
	if err != nil {
		return "", fmt.Errorf("read: %w", err)
	}
	at := slices.IndexFunc(covered, func(it items.Item) bool { return it.ID == a.ItemID })
	if at < 0 {
		return "", fmt.Errorf("read: item %s is not in this chat's context", a.ItemID)
	}
	item := covered[at]
	rows, err := b.service.store.chunksOf(ctx, item.SHA256)
	if err != nil {
		return "", fmt.Errorf("read: %w", err)
	}
	limit := b.service.policy.ReadTextCap
	kept, _, truncated := capped(rows, limit)
	out := readOutput{Item: item, Chunks: []chunkOutput{}, Truncated: truncated}
	for _, r := range kept {
		out.Chunks = append(out.Chunks, chunkOutput{
			Handle: b.handle(),
			Source: r.Kind,
			Chunk:  search.ChunkKey{SourceTextSHA256: r.SourceTextSHA256, Chunker: r.Chunker, Index: r.ChunkIndex},
			Span:   search.Span{Start: r.SpanStart, End: r.SpanEnd},
			Text:   r.Text,
		})
	}
	if truncated {
		out.Note = fmt.Sprintf("the item's text is capped at %d bytes: %d of its %d chunks are shown, and the text stops at the cap", limit, len(out.Chunks), len(rows))
	}
	return encode(out)
}

type extractArgs struct {
	Name        string         `json:"name"`
	Instruction string         `json:"instruction"`
	Schema      jsontext.Value `json:"schema"`
	ItemIDs     []string       `json:"item_ids"`
}

type extractOutput struct {
	ItemID    string         `json:"item_id"`
	Content   jsontext.Value `json:"content"`
	Truncated bool           `json:"truncated,omitzero"`
	Note      string         `json:"note,omitempty"`
}

func (b *binding) extract(ctx context.Context, args jsontext.Value) (string, error) {
	var a extractArgs
	if err := decodeArgs(extractTool, args, &a); err != nil {
		return "", err
	}
	got, err := b.service.Extract(ctx, Extract{
		ContextID:   b.contextID,
		SessionID:   b.sessionID,
		Name:        a.Name,
		Instruction: a.Instruction,
		Schema:      a.Schema,
		ItemIDs:     a.ItemIDs,
	})
	if err != nil {
		return "", fmt.Errorf("extract: %w", err)
	}
	out := extractOutput{ItemID: got.Item.ID, Content: got.Content, Truncated: got.Truncated}
	if got.Truncated {
		out.Note = fmt.Sprintf("the items' text was capped at %d bytes: the model read the text up to the cap", b.service.policy.ExtractTextCap)
	}
	return encode(out)
}

type saveArgs struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

type saveOutput struct {
	ItemID string `json:"item_id"`
	Name   string `json:"name"`
}

func (b *binding) save(ctx context.Context, args jsontext.Value) (string, error) {
	var a saveArgs
	if err := decodeArgs(saveTool, args, &a); err != nil {
		return "", err
	}
	var running storedTurn
	if b.answer != nil {
		running.Items = b.answer.input
		if b.answer.reported != "" {
			running.Model = new(b.service.served(ctx, b.answer.reported))
		}
	}
	item, err := b.service.saveAnalysis(ctx, b.contextID, b.sessionID, agent.CallID(ctx), running, a.Name, a.Content)
	if err != nil {
		return "", fmt.Errorf("%s: %w", saveTool, err)
	}
	return encode(saveOutput{ItemID: item.ID, Name: item.Name})
}

func cut(text string, n int) string {
	for n > 0 && !utf8.RuneStart(text[n]) {
		n--
	}
	return text[:n]
}

func encode(v any) (string, error) {
	raw, err := json.Marshal(v)
	if err != nil {
		return "", err
	}
	return string(raw), nil
}
