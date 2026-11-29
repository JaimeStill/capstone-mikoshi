--| tier: standard
-- Records that a person's response decided the pending calls of one paused
-- child session of a session, by the response's id, in the transaction
-- that records the decisions: the child waits, paused, to run them until
-- an answer of its parent has a free slot for its sub-agent, which then
-- runs it again. It changes no row for a child that is not paused.
UPDATE chat_session SET decision_id = {{decision_id:uuid}}
WHERE id = {{id:uuid}} AND parent_session_id = {{parent_session_id:uuid}} AND status = 'paused'
