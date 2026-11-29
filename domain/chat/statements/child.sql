--| tier: standard
-- One child session of a session, by the child's id, as relay_to_subagent
-- and stop_subagent read it, and as a person's decisions resume it: its
-- status, the id of the call that started it, its target context, the name
-- of its analysis, the instruction its latest run follows, the analysis
-- item it last saved, and the approval of the
-- call that started it, the id of the response that approved the parent's
-- interaction holding the call, its decision time, and its request's id,
-- NULL when a rule allowed the call. No row when the id names no child of
-- the session.
SELECT c.status, c.parent_call_id AS call_id, c.context_id AS target, c.name, c.instruction, c.item_id, i.decision_id, i.decided_at, i.request_id
FROM chat_session c
LEFT JOIN chat_interaction i ON i.session_id = c.parent_session_id AND i.turn_seq = c.parent_turn_seq
  AND i.call_id = c.parent_call_id AND i.decision = 'approve'
WHERE c.id = {{id:uuid}} AND c.parent_session_id = {{parent_session_id:uuid}}
