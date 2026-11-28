package search

import "github.com/standards-lab/sqlate/query"

// Request is one search: Context, the id of the context whose covered
// items it searches; Query, the text the lexical ranking matches; Vector,
// the query's embedding in the active space, nil to rank lexically only;
// Filters, the facets that narrow it; and Size, the number of hits to
// return, 0 for the service's default.
//
// A filter is in the shape of sqlate's query.Filter, under a query
// context filter's operators. An item facet names a field of the items a
// context covers: type, kind, route, duration, or created_at. The source
// facet, source, names the kind of the source a chunk's text comes from,
// one of [SourceKinds], under eq, ne, or in.
type Request struct {
	Context string
	Query   string
	Vector  []float32
	Filters []query.Filter
	Size    int
}

// Result is a search's outcome: its hits, best first, and Reason, set when
// the search ranked lexically only, saying why.
type Result struct {
	Hits   []Hit  `json:"hits"`
	Reason Reason `json:"reason,omitempty"`
}

// Reason says why a search ranked lexically only.
type Reason string

const (
	// ReasonNoVector is a search given no query vector.
	ReasonNoVector Reason = "no_vector"
	// ReasonNoActiveSpace is a search made while no embedding space is
	// active.
	ReasonNoActiveSpace Reason = "no_active_space"
)

// Hit is one distinct chunk text a search found: its SHA-256, its text,
// its fused score, its rank in each ranking, and every in-scope chunk it
// occurs as.
type Hit struct {
	TextSHA256  string       `json:"text_sha256"`
	Text        string       `json:"text"`
	Score       float64      `json:"score"`
	Ranks       Ranks        `json:"ranks"`
	Occurrences []Occurrence `json:"occurrences"`
}

// Ranks is a hit's 1-based rank in each ranking, nil in a ranking that
// does not hold it.
type Ranks struct {
	Lexical  *int `json:"lexical"`
	Semantic *int `json:"semantic"`
}

// Occurrence is one place a hit's text occurs in scope: the item, the
// kind of the source its chunk comes from, the chunk's key, and its span.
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

// Space is the active embedding space, the one the semantic ranking
// reads: its id, the dimensions a query vector must have, its distance
// metric, and the prefix a query's text takes before it is embedded. The
// json tags are the scan contract.
type Space struct {
	ID          int    `json:"id"`
	Dimensions  int    `json:"dimensions"`
	Metric      string `json:"metric"`
	QueryPrefix string `json:"query_prefix"`
}

// SourceKinds returns the kinds a source may be, the values the source
// facet takes: output, metadata, vision, and transcript.
func SourceKinds() []string {
	return []string{"output", "metadata", "vision", "transcript"}
}
