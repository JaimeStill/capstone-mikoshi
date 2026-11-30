--| tier: native
--| native: postgres — INSERT ... ON CONFLICT DO NOTHING on the occurrence's key, so an occurrence an earlier batch or attempt wrote is kept and a replay adds no row. Port: an engine must insert each row unless its key exists, atomically (SQL Server: MERGE with HOLDLOCK; MySQL 8: INSERT IGNORE).
-- Writes the source occurrences of one input, named by its content's
-- SHA-256, one per docproc part a batch carries, each given as its part
-- ID, the part's SHA-256 and content type, its parent part ID and where
-- it was found, NULL for none, and its depth. An occurrence already
-- written is left as it is.
INSERT INTO source_occurrence (input_sha256, part_id, part_sha256, content_type, parent, depth, where_found)
SELECT {{sha256:text}}, p.part_id, p.part_sha256, p.content_type, p.parent, p.depth, p.where_found
FROM UNNEST({{part_ids:text ARRAY}}, {{part_sha256s:text ARRAY}}, {{content_types:text ARRAY}},
  {{parents:text ARRAY}}, {{depths:integer ARRAY}}, {{wheres:text ARRAY}})
  AS p (part_id, part_sha256, content_type, parent, depth, where_found)
ON CONFLICT (input_sha256, part_id) DO NOTHING
