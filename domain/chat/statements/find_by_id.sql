--| tier: standard
-- One session by its id alone, whatever its context, as the read returns
-- it.
SELECT id, context_id, saved, created_at, active_at FROM chat_session WHERE id = {{id:uuid}}
