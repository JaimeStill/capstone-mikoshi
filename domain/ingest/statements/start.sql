--| tier: standard
-- Moves one content's ingest record running at its job attempt's started
-- event: the embedding space and the chunker the attempt resolved to, and
-- the follow's cursor at the event's stream sequence. A record that has
-- ended is left as it is.
UPDATE ingest
SET state = 'running', space = {{space:integer}}, chunker = {{chunker:integer}},
  follow_cursor = {{cursor:bigint}}, updated_at = CURRENT_TIMESTAMP
WHERE sha256 = {{sha256}} AND profile = {{profile}} AND state IN ('pending', 'running')
