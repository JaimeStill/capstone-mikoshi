--| tier: standard
-- The chunks of one item's content, named by its SHA-256, as the read
-- tool returns them: each chunk whose source text a source over the
-- content has, once per source kind and chunk, with its text and its span
-- in the source text, in chunk order: by the first part of the content
-- its source occurs in, then its kind, its source text, its chunker, and
-- its index. The SELECT list is the scan order.
SELECT s.kind, c.source_text_sha256, c.chunker, c.chunk_index, c.span_start, c.span_end, c.text
FROM chunk c
JOIN source s ON s.text_sha256 = c.source_text_sha256
WHERE s.input_sha256 = {{sha256:text}}
GROUP BY s.kind, c.source_text_sha256, c.chunker, c.chunk_index, c.span_start, c.span_end, c.text
ORDER BY MIN(s.part_id), s.kind, c.source_text_sha256, c.chunker, c.chunk_index
