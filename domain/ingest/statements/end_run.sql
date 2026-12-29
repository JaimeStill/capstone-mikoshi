--| tier: standard
-- Ends one content's current run, the one of its record's retries, as the
-- record ends: the outcome, the reason, NULL for none, and when Bunrei
-- ended the job, NULL when the ingest ended without that. A run that has
-- ended is left as it is.
UPDATE ingest_run
SET outcome = {{outcome}}, error = {{error}}, processed_at = {{processed_at:timestamp with time zone}},
  ended_at = CURRENT_TIMESTAMP
WHERE sha256 = {{sha256}} AND profile = {{profile}} AND ended_at IS NULL
  AND retry = (SELECT i.retries FROM ingest i WHERE i.sha256 = {{sha256}} AND i.profile = {{profile}})
