--| tier: standard
-- One child session of a session, by the child's id, as the read of a
-- sub-agent's transcript returns it, in the shape the session read's
-- children list each: its id, the call it runs for and the seq of the
-- parent's turn holding it, its target context, the name of its analysis,
-- its status, the analysis item it last saved, and when its latest run
-- started and ended. No row when the id names no child of the session.
SELECT id, parent_call_id AS call_id, parent_turn_seq AS turn, context_id AS target, name, status, item_id, started_at, ended_at
FROM chat_session
WHERE id = {{id:uuid}} AND parent_session_id = {{parent_session_id:uuid}}
