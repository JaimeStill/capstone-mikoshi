--| tier: standard
-- Ends one content's ingest record in a terminal state, with the reason it
-- ended there, NULL for none, and the follow's cursor at the stream
-- sequence of the job event that ended it. A record that has ended is
-- left as it is.
UPDATE ingest
SET state = {{state}}, error = {{error}}, follow_cursor = {{cursor:bigint}}, updated_at = CURRENT_TIMESTAMP
WHERE sha256 = {{sha256}} AND profile = {{profile}} AND state IN ('pending', 'running')
