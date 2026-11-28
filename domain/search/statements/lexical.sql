--| tier: native
--| native: postgres — full-text search: websearch_to_tsquery parses the query under the simple configuration, @@ matches it against the chunk's stored tsvector, which its GIN index serves, and ts_rank_cd ranks each match; LIMIT caps the candidates. Port: an engine's own full-text predicate and rank (SQL Server: CONTAINSTABLE and its RANK; MySQL: MATCH ... AGAINST).
-- The lexical ranking: the distinct texts of the in-scope chunks that
-- match query, best first by their cover density rank, ties by the text's
-- SHA-256, at most candidates of them. A chunk is in scope when a source
-- of one of the kinds, over the content of one of the items, named by
-- their SHA-256, has its source text.
SELECT c.text_sha256 FROM chunk c
WHERE c.text_search @@ websearch_to_tsquery('simple', {{query:text}})
  AND c.source_text_sha256 IN (
    SELECT s.text_sha256 FROM source s
    WHERE s.input_sha256 IN (SELECT i.sha256 FROM UNNEST({{items:text ARRAY}}) AS i (sha256))
      AND s.kind IN (SELECT k.kind FROM UNNEST({{kinds:text ARRAY}}) AS k (kind))
  )
GROUP BY c.text_sha256
ORDER BY MAX(ts_rank_cd(c.text_search, websearch_to_tsquery('simple', {{query:text}}))) DESC, c.text_sha256
LIMIT {{candidates:integer}}
