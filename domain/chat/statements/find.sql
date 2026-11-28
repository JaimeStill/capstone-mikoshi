--| tier: standard
-- One session by its id, within the context named with it, as the read
-- returns it.
SELECT id, context_id, saved, created_at, active_at FROM chat_session
WHERE id = {{id:uuid}} AND context_id = {{context_id:uuid}}
