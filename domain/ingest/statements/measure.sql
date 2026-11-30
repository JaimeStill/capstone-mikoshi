--| tier: standard
-- Records the duration of one content's ingest record, in seconds, at the
-- job event that carried its media metadata, and moves the follow's cursor
-- to that event's stream sequence. A record that has ended is left as it
-- is.
UPDATE ingest
SET duration = {{duration:double precision}}, follow_cursor = {{cursor:bigint}}, updated_at = CURRENT_TIMESTAMP
WHERE sha256 = {{sha256}} AND profile = {{profile}} AND state IN ('pending', 'running')
