--| tier: standard
-- Sets whether one session, within the context named with it, is saved.
-- An unsave also moves the session's last activity to now, so it is idle
-- from the unsave; a save leaves its last activity as it was. It changes
-- no row when the session does not exist there, or is a child session,
-- which lives as long as its parent.
UPDATE chat_session SET saved = {{saved:boolean}},
  active_at = CASE WHEN {{saved:boolean}} THEN active_at ELSE CURRENT_TIMESTAMP END
WHERE id = {{id:uuid}} AND context_id = {{context_id:uuid}} AND parent_session_id IS NULL
