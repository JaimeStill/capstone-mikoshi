--| tier: standard
-- The calls pending a person's decision that one session's answer waits
-- on, each with the session holding it, that session's context, and, for
-- a child's call, the call that started the child: the session's own, in
-- the order the model made them, then those of each paused child session,
-- a sub-agent that stopped at them, in the order the children were
-- created and, within one, the order its model made them. Then the calls
-- a person has decided of each paused child that waits for a free slot to
-- run them, each with its decision, approve or deny, in the order the
-- responses that decided them were taken, then as above; the decision is
-- empty for a call that waits on a person. The session read lists them
-- all; a response to them and an interrupting message read them and take
-- up the undecided ones; a stop announces them. ix_chat_interaction_session
-- serves each session's order.
SELECT i.id, i.call_id, i.tool AS name, i.arguments, COALESCE(i.decision, '') AS decision, i.session_id, s.context_id, s.parent_call_id
FROM chat_interaction i
JOIN chat_session s ON s.id = i.session_id
WHERE (i.decision IS NULL
    AND (s.id = {{session_id:uuid}} OR (s.parent_session_id = {{session_id:uuid}} AND s.status = 'paused')))
  OR (s.parent_session_id = {{session_id:uuid}} AND s.status = 'paused' AND i.decision_id = s.decision_id)
ORDER BY s.parent_session_id IS NOT NULL, i.decision IS NOT NULL, s.decision_id, s.created_at, s.id, i.turn_seq, i.position
