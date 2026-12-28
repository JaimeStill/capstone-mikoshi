--| tier: standard
-- Sets whether one session, within the context named with it, is saved,
-- its last activity unchanged. It changes no row when the session does not
-- exist there, or is a child session, which lives as long as its parent.
UPDATE chat_session SET saved = {{saved:boolean}}
WHERE id = {{id:uuid}} AND context_id = {{context_id:uuid}} AND parent_session_id IS NULL
