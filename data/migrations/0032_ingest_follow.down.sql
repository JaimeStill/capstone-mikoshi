ALTER TABLE ingest
  DROP CONSTRAINT IF EXISTS cc_ingest_resolution,
  DROP CONSTRAINT IF EXISTS cc_ingest_follow_cursor,
  DROP CONSTRAINT IF EXISTS fk_ingest_chunker,
  DROP CONSTRAINT IF EXISTS fk_ingest_space,
  DROP COLUMN IF EXISTS chunker,
  DROP COLUMN IF EXISTS space,
  DROP COLUMN IF EXISTS follow_cursor;
