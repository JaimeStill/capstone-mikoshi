--| tier: standard
-- Resets one content's ingest record that ended failed, cancelled, or
-- incomplete to pending, clearing the reason it ended and adding one to
-- its retries, for its submission to be made again. Its job, cursor,
-- stream, space, chunker, and duration stay. A record in any other state
-- is left as it is.
UPDATE ingest
SET state = 'pending', error = NULL, retries = retries + 1, updated_at = CURRENT_TIMESTAMP
WHERE sha256 = {{sha256}} AND profile = {{profile}} AND state IN ('failed', 'cancelled', 'incomplete')
