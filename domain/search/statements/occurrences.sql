--| tier: standard
-- The in-scope occurrences of the chunk texts named by texts: each chunk
-- with one of those texts whose source text a source of one of the
-- kinds, over the content of one of the items, named by their SHA-256,
-- has, once per content, kind, and chunk, with the chunk's text and its
-- span in the source text. The SELECT list is the scan order.
SELECT DISTINCT c.text_sha256, c.text, s.input_sha256, s.kind, c.source_text_sha256, c.chunker, c.chunk_index, c.span_start, c.span_end
FROM chunk c
JOIN source s ON s.text_sha256 = c.source_text_sha256
WHERE c.text_sha256 IN (SELECT t.sha256 FROM UNNEST({{texts:text ARRAY}}) AS t (sha256))
  AND s.input_sha256 IN (SELECT i.sha256 FROM UNNEST({{items:text ARRAY}}) AS i (sha256))
  AND s.kind IN (SELECT k.kind FROM UNNEST({{kinds:text ARRAY}}) AS k (kind))
ORDER BY c.text_sha256, s.input_sha256, s.kind, c.source_text_sha256, c.chunker, c.chunk_index
