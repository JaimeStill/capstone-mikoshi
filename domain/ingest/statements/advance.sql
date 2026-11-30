--| tier: standard
-- Moves the follow's cursor on one content's ingest record to the stream
-- sequence of the job event it handled, never back.
UPDATE ingest SET follow_cursor = {{cursor:bigint}}, updated_at = CURRENT_TIMESTAMP
WHERE sha256 = {{sha256}} AND profile = {{profile}} AND follow_cursor < {{cursor:bigint}}
