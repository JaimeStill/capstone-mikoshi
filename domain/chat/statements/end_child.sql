--| tier: standard
-- Ends one child session's run with its status, finished, stopped, or
-- failed, at now, and, when the run saved an analysis item, that item; a
-- run that saved none keeps the item an earlier run saved. It changes no
-- row for a session a person created. The transaction that ends the run
-- adds its result, when the main agent is to read it.
UPDATE chat_session SET status = {{status:text}}, item_id = COALESCE({{item_id:uuid}}, item_id), ended_at = CURRENT_TIMESTAMP
WHERE id = {{id:uuid}} AND parent_session_id IS NOT NULL
