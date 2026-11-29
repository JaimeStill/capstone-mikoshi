--| tier: standard
-- Ends one running child session that the answer running it was cut off
-- from, as the session's next answer finds it: stopped at now, holding
-- its result for the main agent. It changes no row for a child that is not
-- running.
UPDATE chat_session SET status = 'stopped', ended_at = CURRENT_TIMESTAMP, result = {{result:text}}
WHERE id = {{id:uuid}} AND parent_session_id IS NOT NULL AND status = 'running'
