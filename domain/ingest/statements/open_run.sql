--| tier: standard
-- Opens the run of one content's ingest that its record has just begun:
-- the first submission's, its retry 0, or a retry's, its retry the
-- record's retries. A second run of one retry is a unique violation.
INSERT INTO ingest_run (sha256, profile, retry, queued_at)
SELECT sha256, profile, retries, CURRENT_TIMESTAMP FROM ingest
WHERE sha256 = {{sha256}} AND profile = {{profile}}
