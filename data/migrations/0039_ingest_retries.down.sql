ALTER TABLE ingest
  DROP CONSTRAINT IF EXISTS cc_ingest_job,
  ADD CONSTRAINT cc_ingest_job CHECK (job_id IS NOT NULL OR state = 'failed'),
  DROP CONSTRAINT IF EXISTS cc_ingest_retries,
  DROP COLUMN IF EXISTS retries;
