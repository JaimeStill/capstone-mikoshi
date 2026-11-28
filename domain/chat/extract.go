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
	"uuid"

	"github.com/standards-lab/go-ai/protocol"

	"github.com/JaimeStill/capstone-mikoshi/domain/items"
)

const (
	extractMediaType = "application/json"
	extractFormat    = "extraction"
	outputShown      = 200
)

const extractInstructions = "You extract structured data from documents. " +
	"Read the texts given, follow the instruction, and answer with one JSON object in the response format's schema, " +
	"drawing only on what the texts say."

// Extract is an extraction's input: ContextID, the context whose covered
// items it reads; SessionID, the chat session its origin names; Name,
// the name of the analysis it saves; Instruction, what to extract;
// Schema, the JSON Schema of the object the model answers with, a JSON
// object whose type is object; and ItemIDs, the covered items whose chunk
// texts it reads, in the order given.
type Extract struct {
	ContextID   string
	SessionID   string
	Name        string
	Instruction string
	Schema      jsontext.Value
	ItemIDs     []string
}

// Extraction is an extraction's result: the analysis item it saved, as
// the items read by id presents it, with its origin; its content, the
// JSON object the model answered with; and whether the chunk text sent to
// the model stopped at the policy's ExtractTextCap.
type Extraction struct {
	Item      items.Item
	Content   jsontext.Value
	Truncated bool
}

type extractSource struct {
	item items.Item
	rows []chunkRow
}

// Extract reads the chunk texts of the items with the given ids, each
// one the context covers, in the order given and each in chunk order, at
// most the policy's ExtractTextCap bytes of text in all, and calls the
// policy's Model once with them and the instruction, its output held to
// the schema in strict mode. Output that decodes as a JSON object is
// saved, through the items service, as an analysis item named in.Name,
// with that JSON as its content, media type application/json, and
// returned with it. The analysis's origin is the context, the session,
// no turn, the instruction, the schema, the model that served the call,
// and one citation per chunk sent, handles h1, h2, and on, in the order
// sent, each the occurrence of the item it was read from: its source
// kind, its chunk's key, and its span, as the read tool reports them.
// Extraction needs no session: the session id is a plain value its
// origin keeps. A malformed id, an empty name or instruction, a schema
// that is not a JSON object whose type is object, no item ids, an item
// the context does not cover, and an item with no chunks are
// ErrValidation, and the model is not called; no configured agent is
// ErrNoAgent; an unknown context ErrContextNotFound; and output that is
// not a JSON object ErrExtractionOutput, saving nothing.
func (s *Service) Extract(ctx context.Context, in Extract) (Extraction, error) {
	if err := in.validate(); err != nil {
		return Extraction{}, err
	}
	if s.policy.Agent == nil {
		return Extraction{}, ErrNoAgent
	}
	covered, err := s.scope.Scope(ctx, in.ContextID, nil)
	if errors.Is(err, items.ErrContextNotFound) {
		return Extraction{}, fmt.Errorf("%w: %s", ErrContextNotFound, in.ContextID)
	}
	if err != nil {
		return Extraction{}, err
	}
	var sources []extractSource
	for _, id := range in.ItemIDs {
		if slices.ContainsFunc(sources, func(src extractSource) bool { return src.item.ID == id }) {
			continue
		}
		at := slices.IndexFunc(covered, func(it items.Item) bool { return it.ID == id })
		if at < 0 {
			return Extraction{}, fmt.Errorf("%w: item %s is not in the context", ErrValidation, id)
		}
		rows, err := s.store.chunksOf(ctx, covered[at].SHA256)
		if err != nil {
			return Extraction{}, err
		}
		if len(rows) == 0 {
			return Extraction{}, fmt.Errorf("%w: item %s has no chunks: it has not been ingested", ErrValidation, id)
		}
		sources = append(sources, extractSource{item: covered[at], rows: rows})
	}
	prompt, citations, truncated := extractInput(in.Instruction, sources, s.policy.ExtractTextCap)
	resp, err := s.policy.Agent.Generate(ctx, &protocol.Request{
		Model:        s.policy.Model,
		Instructions: extractInstructions,
		Input: []protocol.Item{protocol.Message{
			Role:    protocol.RoleUser,
			Content: []protocol.ContentPart{protocol.InputText{Text: prompt}},
		}},
		Text: protocol.TextParam{Format: protocol.JSONSchemaFormat{Name: extractFormat, Schema: in.Schema, Strict: true}},
	})
	if err != nil {
		return Extraction{}, fmt.Errorf("chat: extract: the model call failed: %w", err)
	}
	content := jsontext.Value(strings.TrimSpace(resp.OutputText()))
	var object map[string]jsontext.Value
	if err := json.Unmarshal(content, &object); err != nil || object == nil {
		shown := string(content)
		if len(shown) > outputShown {
			shown = cut(shown, outputShown) + "..."
		}
		return Extraction{}, fmt.Errorf("%w: the model answered %q", ErrExtractionOutput, shown)
	}
	reported := resp.Model
	if reported == "" {
		reported = s.policy.Model
	}
	instruction := in.Instruction
	item, err := s.scope.CreateAnalysis(ctx, items.CreateAnalysis{
		Name:      in.Name,
		MediaType: extractMediaType,
		Origin: items.Origin{
			ContextID:   in.ContextID,
			SessionID:   in.SessionID,
			Model:       s.served(ctx, reported),
			Instruction: &instruction,
			Schema:      []byte(in.Schema),
			Citations:   citations,
		},
	}, content)
	switch {
	case errors.Is(err, items.ErrContextNotFound):
		return Extraction{}, fmt.Errorf("%w: %s", ErrContextNotFound, in.ContextID)
	case errors.Is(err, items.ErrValidation):
		return Extraction{}, fmt.Errorf("%w: %w", ErrValidation, err)
	case err != nil:
		return Extraction{}, err
	}
	return Extraction{Item: item, Content: content, Truncated: truncated}, nil
}

func (in Extract) validate() error {
	if err := ids(in.ContextID, in.SessionID); err != nil {
		return err
	}
	if in.Name == "" {
		return fmt.Errorf("%w: name must not be empty", ErrValidation)
	}
	if strings.TrimSpace(in.Instruction) == "" {
		return fmt.Errorf("%w: instruction must not be empty", ErrValidation)
	}
	var schema map[string]jsontext.Value
	if len(in.Schema) == 0 || json.Unmarshal(in.Schema, &schema) != nil || schema == nil {
		return fmt.Errorf("%w: schema must be a JSON Schema object", ErrValidation)
	}
	var kind string
	if json.Unmarshal(schema["type"], &kind) != nil || kind != "object" {
		return fmt.Errorf(`%w: schema's type must be "object": an extraction answers with a JSON object`, ErrValidation)
	}
	if len(in.ItemIDs) == 0 {
		return fmt.Errorf("%w: item ids must name at least one item", ErrValidation)
	}
	for _, id := range in.ItemIDs {
		if _, err := uuid.Parse(id); err != nil {
			return fmt.Errorf("%w: item id %q must be a UUID, an item's id as list or search returns it", ErrValidation, id)
		}
	}
	return nil
}

func extractInput(instruction string, sources []extractSource, limit int) (string, []items.Citation, bool) {
	var prompt strings.Builder
	prompt.WriteString("Instruction: " + instruction + "\n")
	citations := []items.Citation{}
	budget := limit
	truncated := false
	for _, src := range sources {
		if truncated {
			break
		}
		fmt.Fprintf(&prompt, "\nItem %s, %s (%s):\n", src.item.ID, src.item.Name, src.item.MediaType)
		var kept []chunkRow
		kept, budget, truncated = capped(src.rows, budget)
		for _, r := range kept {
			prompt.WriteString(r.Text + "\n")
			citations = append(citations, items.Citation{
				Handle: handlePrefix + strconv.Itoa(len(citations)+1),
				Occurrences: []items.Occurrence{{
					ItemID: src.item.ID,
					Source: r.Kind,
					Chunk:  items.ChunkKey{SourceTextSHA256: r.SourceTextSHA256, Chunker: r.Chunker, Index: r.ChunkIndex},
					Span:   items.Span{Start: r.SpanStart, End: r.SpanEnd},
				}},
			})
		}
	}
	if truncated {
		fmt.Fprintf(&prompt, "\nThe texts stop here, at a cap of %d bytes.\n", limit)
	}
	return prompt.String(), citations, truncated
}

func capped(rows []chunkRow, budget int) ([]chunkRow, int, bool) {
	var kept []chunkRow
	for _, r := range rows {
		if len(r.Text) > budget {
			r.Text = cut(r.Text, budget)
			if r.Text != "" {
				kept = append(kept, r)
			}
			return kept, budget - len(r.Text), true
		}
		kept = append(kept, r)
		budget -= len(r.Text)
	}
	return kept, budget, false
}
