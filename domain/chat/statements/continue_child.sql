--| tier: standard
-- Runs one paused child session of a session again, as a person's
-- decisions on its pending calls resume its sub-agent within the parent's
-- answer, keeping the start of its run. It changes no row for a child that
-- is not paused.
UPDATE chat_session SET status = 'running'
WHERE id = {{id:uuid}} AND parent_session_id = {{parent_session_id:uuid}} AND status = 'paused'
