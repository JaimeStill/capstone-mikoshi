--| tier: standard
-- The child sessions of one session, in the order they first started, by
-- their ids, which the service mints in time order when it starts each,
-- as the session read lists them: each child's id, the call it runs for
-- and the seq of the parent's turn holding it, its target context, the
-- name of its analysis, its status, the analysis item it last saved, and
-- when its latest run started and ended. uq_chat_session_parent_call's
-- index, led by the parent, serves the read.
SELECT id, parent_call_id AS call_id, parent_turn_seq AS turn, context_id AS target, name, status, item_id, started_at, ended_at
FROM chat_session
WHERE parent_session_id = {{parent_session_id:uuid}}
ORDER BY id
