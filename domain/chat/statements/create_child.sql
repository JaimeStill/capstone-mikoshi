--| tier: standard
--| returning: find_by_id
-- Inserts the child session a start_subagent call runs its sub-agent in,
-- its id minted by the service, under the target context, naming its
-- parent session, the seq of the parent's turn holding the call, the
-- call's id, the name of the analysis it saves, and the instruction its
-- sub-agent follows, running from now. A
-- call that already has its child is a unique violation; an unknown
-- context or parent a foreign key violation.
INSERT INTO chat_session (id, context_id, parent_session_id, parent_turn_seq, parent_call_id, name, instruction, status, started_at)
VALUES (
  {{id:uuid}}, {{context_id:uuid}}, {{parent_session_id:uuid}}, {{parent_turn_seq:integer}}, {{parent_call_id:text}},
  {{name:text}}, {{instruction:text}}, 'running', CURRENT_TIMESTAMP
)
