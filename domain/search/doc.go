// Package search is the search domain layer: hybrid search over the
// chunks of the items a context covers, fusing a lexical and a semantic
// ranking. It resolves a context's covered items through the items
// service, and reaches the items domain through that service alone; the
// fusion and the hit types import no other Mikoshi domain.
//
// A search's scope is the set of items the context covers, the set the
// items service's covered read pages, narrowed by the item facets, type,
// kind, route, duration, and created_at. Their content's SHA-256s feed
// every chunk statement as an array: a chunk is in scope when a source of
// one of those contents, of a kind the source facet allows, has its
// source text, so a chunk only out-of-scope items lead to is never read.
//
// Both rankings run in one read-only transaction. The lexical ranking
// matches the query against each in-scope chunk's stored simple tsvector
// with websearch_to_tsquery and ranks by ts_rank_cd. The semantic ranking
// takes a query vector the caller has embedded in the active space,
// resolved through its active marker, and reads the nearest in-scope
// embeddings by the space's metric through the space's own HNSW index,
// under the policy's hnsw.ef_search and hnsw.iterative_scan, set for the
// transaction, then re-sorts the candidates by exact distance. Each
// registered space has a nearest-neighbour statement of its own, named
// nearest_space_<id>, since an index serves only a query that repeats its
// cast and space predicate; the startup check fails when a registered
// space has none. A search with no vector, or made while no space is
// active, ranks lexically only and says why. [Fuse] fuses the rankings by
// reciprocal rank fusion.
//
// The package's API:
//
//   - [Service], built by [New] over the items service and [Options]:
//     the search and the active space.
//   - [Request], [Result], and [Reason] with [ReasonNoVector] and
//     [ReasonNoActiveSpace]: a search's input, its outcome, and why it
//     ranked lexically only.
//   - [Hit], [Ranks], [Occurrence], [ChunkKey], and [Span]: a hit and
//     where its text occurs.
//   - [Space]: the active space a query is embedded in.
//   - [Fuse]: the reciprocal rank fusion of the two rankings.
//   - [SourceKinds]: the values the source facet takes.
//   - [ErrValidation]: a refused search; [ErrContextNotFound]: a search
//     of an unknown context; [ErrNoActiveSpace]: no space is active.
package search
