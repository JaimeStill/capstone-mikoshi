--| tier: native
--| native: pgvector — space 1's nearest-neighbour read through its partial HNSW index, ix_embedding_space_1: the cast to vector(1024) and the space predicate the index repeats, ordered by the cosine distance operator <=> under a LIMIT, the approximate candidates kept in a MATERIALIZED CTE and re-sorted by their exact distance. Port: an engine's own approximate nearest-neighbour index and query, or a separate vector store.
-- Space 1's semantic ranking: the in-scope chunk texts whose embedding in
-- space 1 is nearest vector by cosine distance, at most candidates of
-- them, read through the space's index, then nearest first by their exact
-- distance, ties by the text's SHA-256. An embedding that holds an error
-- has no vector and is not read. A chunk is in scope when a source of one
-- of the kinds, over the content of one of the items, named by their
-- SHA-256, has its source text.
WITH nearest AS MATERIALIZED (
  SELECT e.chunk_text_sha256, e.embedding::vector(1024) <=> {{vector:vector(1024)}} AS distance
  FROM embedding e
  WHERE e.space = 1
    AND e.embedding IS NOT NULL
    AND e.chunk_text_sha256 IN (
      SELECT c.text_sha256 FROM chunk c
      WHERE c.source_text_sha256 IN (
        SELECT s.text_sha256 FROM source s
        WHERE s.input_sha256 IN (SELECT i.sha256 FROM UNNEST({{items:text ARRAY}}) AS i (sha256))
          AND s.kind IN (SELECT k.kind FROM UNNEST({{kinds:text ARRAY}}) AS k (kind))
      )
    )
  ORDER BY e.embedding::vector(1024) <=> {{vector:vector(1024)}}
  LIMIT {{candidates:integer}}
)
SELECT n.chunk_text_sha256 FROM nearest n ORDER BY n.distance, n.chunk_text_sha256
