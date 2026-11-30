ALTER TABLE ingest
  DROP CONSTRAINT IF EXISTS cc_ingest_duration,
  DROP COLUMN IF EXISTS duration;
