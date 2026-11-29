--| tier: standard
-- The child sessions of one session that hold results the main agent has
-- yet to take, and those still running, which no answer runs since the
-- answer that ran them was cut off, as the session's next answer reads
-- them under its lease: a row per held result, with its id and its text,
-- and one with neither for a running child that holds none, each with the
-- child's id, its target context, the name of its analysis, and its
-- status, in the order the children first started, then the order their
-- runs ended. uq_chat_session_parent_call's index, led by the parent, and
-- ix_chat_child_result_session serve the read.
SELECT s.id, s.context_id AS target, s.name, s.status, r.id AS result_id, r.result
FROM chat_session s
LEFT JOIN chat_child_result r ON r.session_id = s.id
WHERE s.parent_session_id = {{parent_session_id:uuid}} AND (s.status = 'running' OR r.id IS NOT NULL)
ORDER BY s.id, r.id
