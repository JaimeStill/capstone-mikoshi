--| tier: native
--| native: postgres — INSERT ... ON CONFLICT DO NOTHING on the source's key, so a source an earlier batch or attempt wrote is kept and a replay adds no row. Port: an engine must insert each row unless its key exists, atomically (SQL Server: MERGE with HOLDLOCK; MySQL 8: INSERT IGNORE).
-- Writes the sources of one input, named by its content's SHA-256, one per
-- source text a batch carries, each given as its occurrence's part ID, its
-- kind, its text's SHA-256, and the name, version, and configuration hash
-- of the stage that made it, all NULL for none. A source already written
-- is left as it is.
INSERT INTO source (input_sha256, part_id, kind, text_sha256, stage_name, stage_version, stage_config)
SELECT {{sha256:text}}, s.part_id, s.kind, s.text_sha256, s.stage_name, s.stage_version, s.stage_config
FROM UNNEST({{part_ids:text ARRAY}}, {{kinds:text ARRAY}}, {{text_sha256s:text ARRAY}},
  {{stage_names:text ARRAY}}, {{stage_versions:text ARRAY}}, {{stage_configs:text ARRAY}})
  AS s (part_id, kind, text_sha256, stage_name, stage_version, stage_config)
ON CONFLICT (input_sha256, part_id, kind, text_sha256) DO NOTHING
