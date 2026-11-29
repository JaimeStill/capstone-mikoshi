--| tier: standard
-- Deletes held results of the child sessions of one session, by their
-- ids, in the transaction that appends the main agent's turn taking them,
-- so a result is delivered once, and a call that does not commit leaves
-- them held for the session's next answer.
DELETE FROM chat_child_result
WHERE id IN ({{ids...:uuid}})
  AND session_id IN (SELECT id FROM chat_session WHERE parent_session_id = {{parent_session_id:uuid}})
