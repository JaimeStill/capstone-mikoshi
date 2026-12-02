--| tier: standard
-- The content Mikoshi submitted to Bunrei as the job job_id, by its
-- SHA-256, when an ingest record names the job; no row for a job Mikoshi
-- did not submit, or has not yet recorded.
SELECT sha256 FROM ingest WHERE job_id = {{job_id:uuid}} FETCH FIRST 1 ROWS ONLY
