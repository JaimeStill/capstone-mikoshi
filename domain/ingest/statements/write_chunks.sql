--| tier: native
--| native: postgres — INSERT ... ON CONFLICT DO NOTHING on the chunk's key, so a chunk any content's batch wrote is kept and a replay adds no row. Port: an engine must insert each row unless its key exists, atomically (SQL Server: MERGE with HOLDLOCK; MySQL 8: INSERT IGNORE).
-- Writes the chunks a batch carries under one chunker, each given as its
-- source text's SHA-256, its index in that text, its text, its span, and
-- its text's SHA-256. A chunk already written is left as it is.
INSERT INTO chunk (source_text_sha256, chunker, chunk_index, text, span_start, span_end, text_sha256)
SELECT c.source_text_sha256, {{chunker:integer}}, c.chunk_index, c.chunk_text, c.span_start, c.span_end, c.text_sha256
FROM UNNEST({{source_text_sha256s:text ARRAY}}, {{indexes:integer ARRAY}}, {{texts:text ARRAY}},
  {{span_starts:integer ARRAY}}, {{span_ends:integer ARRAY}}, {{text_sha256s:text ARRAY}})
  AS c (source_text_sha256, chunk_index, chunk_text, span_start, span_end, text_sha256)
ON CONFLICT (source_text_sha256, chunker, chunk_index) DO NOTHING
