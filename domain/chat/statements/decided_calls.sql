--| tier: standard
-- The calls of one child session that one response decided, as the answer
-- that resumes the child, once a slot is free, reads them: each call's id,
-- its decision, approve or deny, and the note, in the order its model made
-- them. ix_chat_interaction_session serves the read.
SELECT call_id, decision, note
FROM chat_interaction
WHERE session_id = {{session_id:uuid}} AND decision_id = {{decision_id:uuid}}
ORDER BY turn_seq, position
