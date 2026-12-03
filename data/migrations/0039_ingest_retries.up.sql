-- The count of an ingest record's retries: each retry of a failed,
-- cancelled, or incomplete ingest resets the record to pending and adds
-- one. A retried refusal is pending with no job until its submission is
-- made again, so a record without a job is now pending or failed.
ALTER TABLE ingest
  ADD COLUMN retries integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT cc_ingest_retries CHECK (retries >= 0),
  DROP CONSTRAINT cc_ingest_job,
  ADD CONSTRAINT cc_ingest_job CHECK (job_id IS NOT NULL OR state IN ('pending', 'failed'));
