--| tier: standard
--| returning: queued_message
-- Queues one person's message to a session, its id minted by the service
-- and its number the next of the identity, in the transaction that locked
-- the session's row.
INSERT INTO chat_queued_message (id, session_id, text)
VALUES ({{id:uuid}}, {{session_id:uuid}}, {{text:text}})
