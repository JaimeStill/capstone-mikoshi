--| tier: standard
-- The calls pending a person's decision that one session's answer waits
-- on, each with the session holding it, that session's context, and, for
-- a child's call, the call that started the child: the session's own, in
-- the order the model made them, then those of each paused child session,
-- a sub-agent that stopped at them, in the order the children were
-- created and, within one, the order its model made them. The session
-- read lists them, a response to them and an interrupting message read
-- them, and a stop announces them. ix_chat_interaction_session serves each
-- session's order.
SELECT i.id, i.call_id, i.tool AS name, i.arguments, i.session_id, s.context_id, s.parent_call_id
FROM chat_interaction i
JOIN chat_session s ON s.id = i.session_id
WHERE i.decision IS NULL
  AND (s.id = {{session_id:uuid}} OR (s.parent_session_id = {{session_id:uuid}} AND s.status = 'paused'))
ORDER BY s.parent_session_id IS NOT NULL, s.created_at, s.id, i.turn_seq, i.position
