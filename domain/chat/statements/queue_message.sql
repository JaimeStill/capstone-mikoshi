--| tier: standard
--| returning: queued_message
-- Queues one person's message to a session, its id minted by the service,
-- its number the next of the identity, and whether it interrupts the
-- running answer, in the transaction that locked the session's row.
INSERT INTO chat_queued_message (id, session_id, text, interrupt)
VALUES ({{id:uuid}}, {{session_id:uuid}}, {{text:text}}, {{interrupt:boolean}})
