--| tier: standard
-- Sets whether one session, within the context named with it, is saved.
-- It changes no row when the session does not exist there.
UPDATE chat_session SET saved = {{saved:boolean}}
WHERE id = {{id:uuid}} AND context_id = {{context_id:uuid}}
