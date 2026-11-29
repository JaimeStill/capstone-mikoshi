--| tier: standard
--| returning: find_by_id
-- Inserts the child session a bound analysis's call runs its sub-agent
-- in, its id minted by the service, under the target context, naming its
-- parent session and the call. A call that already has its child is a
-- unique violation; an unknown context or parent a foreign key violation.
INSERT INTO chat_session (id, context_id, parent_session_id, parent_call_id)
VALUES ({{id:uuid}}, {{context_id:uuid}}, {{parent_session_id:uuid}}, {{parent_call_id:text}})
