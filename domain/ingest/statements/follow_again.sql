--| tier: standard
-- Moves one content's retried ingest record running, for its job's
-- follow to read on from its cursor. Its job, cursor, stream, space,
-- chunker, and duration stay. A record in any state but pending is left
-- as it is.
UPDATE ingest SET state = 'running', updated_at = CURRENT_TIMESTAMP
WHERE sha256 = {{sha256}} AND profile = {{profile}} AND state = 'pending'
