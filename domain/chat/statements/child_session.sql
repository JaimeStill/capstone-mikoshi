--| tier: standard
-- The child session one call of a parent session runs its sub-agent in,
-- the call named by the seq of the parent's turn holding it and its id,
-- as the read returns a session. uq_chat_session_parent_call serves the
-- read.
SELECT id, context_id, saved, created_at, active_at FROM chat_session
WHERE parent_session_id = {{parent_session_id:uuid}} AND parent_turn_seq = {{parent_turn_seq:integer}}
  AND parent_call_id = {{parent_call_id:text}}
