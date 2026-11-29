--| tier: standard
-- Clears the held results of child sessions of one session, by their ids,
-- in the transaction that appends the main agent's turn taking them, so a
-- result is delivered once, and a call that does not commit leaves them
-- held for the session's next answer.
UPDATE chat_session SET result = NULL
WHERE parent_session_id = {{parent_session_id:uuid}} AND id IN ({{ids...:uuid}})
