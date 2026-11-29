--| tier: standard
-- Holds one ended child session's result for the main agent, as an answer
-- that stops for a decision after the child ended, before the main agent
-- took the result, leaves it for the session's next answer.
UPDATE chat_session SET result = {{result:text}}
WHERE id = {{id:uuid}} AND parent_session_id = {{parent_session_id:uuid}}
