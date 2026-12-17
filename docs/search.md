# Search

Search finds the chunk texts a context's items lead to that best match a query. The search
domain, [`domain/search`](../domain/search), ranks the in-scope chunks twice, lexically and by
nearest neighbour, fuses the two rankings, and serves the result under
`/api/contexts/{id}/search`. Its service method, `Service.Search`, is the same search for an
in-process caller. The domain reaches the items domain only through the items service, which
resolves the context's covered items ([Items](items.md#reads-references-and-covered-items)).

## Scope

A search covers exactly what the context covers: the items the covered-items read pages, those
referenced in every explicit context of the context's subtree and those each query context of
the subtree selects. A search of the root therefore covers only the items referenced somewhere
in the tree or selected by one of its query contexts, never every item. The item filters narrow
that set ([Filters](#filters)).

The covered items name their content by SHA-256. A chunk is in scope when a source of one of
those contents, of a kind the source filter allows, has the chunk's source text, so a chunk only
out-of-scope items lead to is never read, even when its text also occurs in scope.

## The rankings and fusion

Both rankings run in one read-only, repeatable-read transaction, each reading at most
`candidates` chunk texts.

- **Lexical.** The in-scope chunk texts whose stored `simple` tsvector matches the query under
  `websearch_to_tsquery('simple', ...)`, best first by `ts_rank_cd`, ties by the text's SHA-256.
- **Semantic.** Before the transaction, the service reads the active space
  ([The active space](#the-active-space)) and embeds its query prefix followed by the query
  through the embedding endpoint. The ranking reads the in-scope embeddings in that space
  nearest the query's vector by the space's metric, through the space's HNSW index, then
  re-sorts those candidates by their exact distance. A chunk whose embedding holds an error has
  no vector and ranks lexically only.

Reciprocal rank fusion merges the two. A hit is one distinct chunk text, keyed by its SHA-256,
scoring the sum of `1/(k + rank)` over the rankings that hold it, its rank 1-based and `k` the
`rrf_k` setting, 60 by default. Hits are ordered by score, highest first, ties broken by the
SHA-256, and the first `size` return.

## Hits

A hit reads as:

- `text_sha256` and `text`: the chunk text and its SHA-256.
- `score`: its fused score.
- `ranks`: `{"lexical", "semantic"}`, its 1-based rank in each ranking, `null` in one that does
  not hold it.
- `occurrences`: every in-scope place the text occurs, each with `item_id`, `source` (the
  source's kind), `chunk` (`source_text_sha256`, `chunker`, `index`), and `span` (`start` and
  `end`, byte offsets into the source text). An item whose content holds the text through two
  sources or two chunks occurs once for each.

## Filters

A filter narrows the search. The item filters name a field of the covered items: `type`, `kind`,
`route`, `duration` (a number), and `created_at` (a time), under sqlate's filter operators, `eq`,
`ne`, `gt`, `ge`, `lt`, `le`, `like`, `in`, `null`, and `notnull`, each value cast to the field's
type. The source filter, `source`, names the kind of the source a chunk's text comes from,
`output`, `metadata`, `vision`, or `transcript`, under `eq`, `ne`, or `in`; with no source filter,
every kind is in scope. Every filter applies: a hit occurs in an item every item filter selects,
through a source every source filter allows.

## The HTTP read

`GET /api/contexts/{id}/search` takes its request in the query string:

| Parameter | Meaning |
|-----------|---------|
| `q` | The query, required and not blank; one value, with no operator. |
| `size` | The number of hits, `default_size` when absent, at most `max_size` ([Configuration](#configuration)). |
| `field[op]=value` | A filter, such as `route[eq]=vision` or `created_at[ge]=2026-01-01T00:00:00Z`. `in` takes a comma-separated list, and repeating its parameter adds to the list; `null` and `notnull` ignore the value; every other operator takes one value. |

It answers 200 with the hits, best first, and the semantic ranking's status:

```json
{
  "hits": [
    {
      "text_sha256": "…",
      "text": "…",
      "score": 0.0327,
      "ranks": {"lexical": 1, "semantic": 2},
      "occurrences": [
        {
          "item_id": "…",
          "source": "output",
          "chunk": {"source_text_sha256": "…", "chunker": 1, "index": 0},
          "span": {"start": 0, "end": 512}
        }
      ]
    }
  ],
  "semantic": {"ran": true}
}
```

A search that finds nothing answers an empty `hits` list. Nothing pages a search, and the
service always embeds the query itself, so a caller passes no vector; a `page`, `cursor`, or
`sort` parameter is refused. Every refusal is a problem response:

- 400: a malformed id; a missing or blank `q`, or a `q` with an operator or two values; a `page`,
  `cursor`, or `sort`; a filter the search does not take, a filter with no operator, an operator
  its filter does not take, or a value its field does not read; a `size` that is not a number,
  below 1, or above `max_size`.
- 404: an unknown context.
- 503: the database is unreachable, or the search's ranking failed.

## Lexical-only answers

When the semantic ranking cannot run, the search answers from the lexical ranking alone, its
`semantic` status `{"ran": false, "reason": "<code>"}`, and logs the reason, the space, and the
error, never the query or the token. The reasons are stable codes:

| Reason | When | Logged at |
|--------|------|-----------|
| `no_endpoint` | No embedding endpoint is configured (`embedding.base_url` is empty) | debug |
| `no_active_space` | No embedding space is active | warn |
| `endpoint_unreachable` | The endpoint was not reached, or did not answer within the timeout | warn |
| `endpoint_error` | The endpoint answered with an error, an unreadable reply, or a vector holding a NaN or an infinity | warn |
| `dimension_mismatch` | The vector's length is not the active space's dimensions | warn |

A failed lexical ranking answers 503, as does any failure of the search's read-only transaction:
the semantic ranking, or the read of the hits' occurrences. A caller that hangs up mid-search is
not reported as a failed ranking.

## Configuration

Two blocks configure search, both fixed at startup; nothing edits them at runtime.

The `search` block is the search policy. Each field has a `MIKOSHI_SEARCH_<FIELD>` override,
such as `MIKOSHI_SEARCH_MAX_SIZE`.

| Field | Default | Meaning |
|-------|---------|---------|
| `rrf_k` | 60 | The reciprocal rank fusion constant |
| `candidates` | 100 | The most chunk texts each ranking reads |
| `ef_search` | 100 | pgvector's `hnsw.ef_search` for the nearest-neighbour read |
| `iterative_scan` | `relaxed_order` | pgvector's `hnsw.iterative_scan`: `off`, `strict_order`, or `relaxed_order` |
| `default_size` | 20 | The hits a search returns when it names no `size` |
| `max_size` | 100 | The most hits a search may name |

Startup refuses the block, naming the field, when a number is not positive, `default_size` is
above `max_size`, `max_size` is above `candidates`, `ef_search` is below `candidates` or above
pgvector's 1000, or `iterative_scan` is another value.

The `embedding` block names the OpenAI-compatible endpoint a query is embedded through, which
the composition root reaches through [go-ai](https://github.com/standards-lab/go-ai). Each field
has a `MIKOSHI_EMBEDDING_<FIELD>` override, such as `MIKOSHI_EMBEDDING_BASE_URL`.

| Field | Default | Meaning |
|-------|---------|---------|
| `base_url` | empty | The endpoint's base URL; empty configures none, and every search is lexical-only |
| `model` | `intfloat/multilingual-e5-large` | The name the endpoint serves the embedding model under |
| `token` | empty | The bearer token, none sent when empty |
| `timeout` | 30s | The most one embedding request may take |

`config.json` leaves `base_url` empty, and `config.local.json` sets it to the development
endpoint, the model gateway's embedding alias. `model` is the name the endpoint serves the model
under: an endpoint that serves the model directly takes the model's own name, the default; a gateway
alias takes the alias's name as its only model name, so `config.local.json` sets `model` to
`embedding`. The token is a secret, kept in the gitignored `secrets.json` or
`MIKOSHI_EMBEDDING_TOKEN`, never in a plain committed file, a log, or a startup error. `mise run
serve`, `mise run dev`, and `mise run integration` set `MIKOSHI_EMBEDDING_TOKEN`, when it is unset,
from fnox's `AI_GATEWAY_TOKEN`, Mikoshi's gateway key ([Secrets](secrets.md)). Startup refuses a
`base_url` that is not an absolute `http` or `https` URL, a `base_url` with no `model`, and a
timeout that is not positive. The endpoint joins no readiness check: a search reaches it only when
it embeds a query.

## The active space

An embedding space is the space of the vectors one served model produces, a row of
`embedding_space` ([`0001_embedding_space`](../data/migrations/0001_embedding_space.up.sql)).
[`0014_active_space`](../data/migrations/0014_active_space.up.sql) adds the `active` marker: a
unique partial index over the active rows holds at most one space active, and the migration
marks space 1 active. Search reads the active space's id, dimensions, metric, and query prefix
through the marker, embeds in it, and ranks in it.

## The native statements

Search's statements live in [`domain/search/statements`](../domain/search/statements). Three
are native tier, each headed with the form it uses and its port
([Stack](stack.md#standard-and-native-tiers)):

- [`lexical.sql`](../domain/search/statements/lexical.sql): PostgreSQL full-text search,
  `@@`, `websearch_to_tsquery`, and `ts_rank_cd` over the chunk's stored tsvector, which its
  GIN index serves. Port: the engine's own full-text predicate and rank, `CONTAINSTABLE` (SQL
  Server) or `MATCH ... AGAINST` (MySQL).
- [`scan_settings.sql`](../domain/search/statements/scan_settings.sql): pgvector's
  `hnsw.ef_search` and `hnsw.iterative_scan`, set for the rest of the transaction through
  `set_config(..., true)`, the form of `SET LOCAL` that takes parameters. Each search
  transaction sets `iterative_scan` explicitly, `relaxed_order` by default, rather than taking
  pgvector's own default, which is `strict_order` from pgvector 1.0. The nearest-neighbour read
  re-sorts its candidates by exact distance in a materialized step, so a strict order from the
  index would cost time and gain nothing. Port: an engine without pgvector's HNSW scan has no
  such settings.
- [`nearest_space_1.sql`](../domain/search/statements/nearest_space_1.sql): space 1's
  nearest-neighbour read, through its partial HNSW index `ix_embedding_space_1`, the
  candidates kept in a `MATERIALIZED` CTE and re-sorted by exact distance. Port: the engine's
  own approximate nearest-neighbour index and query, or a separate vector store.

An HNSW index serves only a query that repeats its cast and its space predicate, so each
registered space has a nearest-neighbour statement of its own, named `nearest_space_<id>`; the
service maps each statement to the space its file name carries. Startup checks every search
statement against the migrated schema, and fails when a registered space has no
nearest-neighbour statement.

The planner skips a small space's HNSW index and sorts the space's rows by distance instead,
so the answer is exact rather than approximate. At the default depth of 100 candidates, it
prefers a sequential read below a few thousand rows. At a depth of 5, it reads the primary key
`pk_embedding` below roughly 750–1,000 rows in space 1, even with sequential scans disabled. The
integration suite proves the index scan over 2,000 embeddings at a depth of 10.
