--| tier: standard
-- Ends one child session's run with its status, finished or failed, and
-- the analysis item it saved, NULL when it saved none, at now. It changes
-- no row for a session a person created.
UPDATE chat_session SET status = {{status:text}}, item_id = {{item_id}}, ended_at = CURRENT_TIMESTAMP
WHERE id = {{id:uuid}} AND parent_session_id IS NOT NULL
