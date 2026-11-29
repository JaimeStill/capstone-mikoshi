--| tier: standard
-- The status of one child session of a session, by the child's id, as a
-- message sent to its sub-agent reads it in the transaction that locked
-- the parent's row; no row when the id names no child of the session.
SELECT status FROM chat_session
WHERE id = {{id:uuid}} AND parent_session_id = {{parent_session_id:uuid}}
