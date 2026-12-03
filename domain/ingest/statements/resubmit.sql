--| tier: standard
-- Records the resubmission of one content's retried ingest record: its
-- state, the job Bunrei queued, NULL for a refusal, and the refusal, NULL
-- for a job. The follow's cursor goes back to 0 and the job stream's
-- creation time to NULL, which the new job's first follow records. Its
-- space, chunker, duration, and retries stay. A record in any state but
-- pending is left as it is.
UPDATE ingest
SET state = {{state}}, job_id = {{job_id:uuid}}, error = {{error}}, follow_cursor = 0, follow_created = NULL,
  updated_at = CURRENT_TIMESTAMP
WHERE sha256 = {{sha256}} AND profile = {{profile}} AND state = 'pending'
