--| tier: standard
-- Holds one result of a child session's run for the main agent, its id
-- minted by the service in time order, in the transaction that ends the
-- run, until the main agent's turn that takes it commits.
INSERT INTO chat_child_result (id, session_id, result)
VALUES ({{id:uuid}}, {{session_id:uuid}}, {{result:text}})
