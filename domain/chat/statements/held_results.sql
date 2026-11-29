--| tier: standard
-- The child sessions of one session whose results the main agent has yet
-- to take, as the session's next answer reads them under its lease: those
-- that hold a result, and those still running, which no answer runs
-- since the answer that ran them was cut off, each with its target
-- context, the name of its analysis, its status, and its result, in the
-- order they first started. uq_chat_session_parent_call's index, led by
-- the parent, serves the read.
SELECT id, context_id AS target, name, status, result
FROM chat_session
WHERE parent_session_id = {{parent_session_id:uuid}} AND (status = 'running' OR result IS NOT NULL)
ORDER BY id
