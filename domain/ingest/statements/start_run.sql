--| tier: standard
-- Records an attempt of the job of one content's current run, the one of
-- its record's retries, at the attempt's started event: the attempt, and,
-- when it is the first the run knows of, the event's time as the run's
-- start. A run that has ended is left as it is.
UPDATE ingest_run
SET started_at = COALESCE(started_at, {{started_at:timestamp with time zone}}), attempt = {{attempt:integer}}
WHERE sha256 = {{sha256}} AND profile = {{profile}} AND ended_at IS NULL
  AND retry = (SELECT i.retries FROM ingest i WHERE i.sha256 = {{sha256}} AND i.profile = {{profile}})
