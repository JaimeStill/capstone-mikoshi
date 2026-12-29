--| tier: standard
-- One session by its id, within the context named with it, as the read
-- returns it. A child session, a bound analysis's sub-agent, is no
-- session of its context's: it is reached through its parent alone.
SELECT id, context_id, name, saved, created_at, active_at FROM chat_session
WHERE id = {{id:uuid}} AND context_id = {{context_id:uuid}} AND parent_session_id IS NULL
