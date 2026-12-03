--| tier: standard
--| transaction: required
-- One content's ingest record under one processing profile, as find reads
-- it, locked for the rest of the transaction, so the follows of one job
-- handle each of its events in turn and a follow that finds the cursor
-- past an event skips it.
SELECT sha256, profile, state, job_id, error, follow_cursor, follow_created, space, chunker, duration, retries FROM ingest
WHERE sha256 = {{sha256}} AND profile = {{profile}}
FOR UPDATE
