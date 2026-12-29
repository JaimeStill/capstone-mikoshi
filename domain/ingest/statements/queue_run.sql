--| tier: standard
-- Records the job of one content's current run, the one of its record's
-- retries: the job its submission queued, or the job of an earlier run
-- that a retry follows again, whose start and attempt it takes, since the
-- job's started event may lie behind the follow's cursor. A run that has
-- ended is left as it is.
UPDATE ingest_run
SET job_id = {{job_id:uuid}},
  started_at = (
    SELECT MIN(p.started_at) FROM ingest_run p
    WHERE p.sha256 = {{sha256}} AND p.profile = {{profile}} AND p.job_id = {{job_id:uuid}}
  ),
  attempt = (
    SELECT MAX(p.attempt) FROM ingest_run p
    WHERE p.sha256 = {{sha256}} AND p.profile = {{profile}} AND p.job_id = {{job_id:uuid}}
  )
WHERE sha256 = {{sha256}} AND profile = {{profile}} AND ended_at IS NULL
  AND retry = (SELECT i.retries FROM ingest i WHERE i.sha256 = {{sha256}} AND i.profile = {{profile}})
