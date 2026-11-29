--| tier: standard
--| returning: queued_message
-- Queues one message to a session, a person's or one the main agent
-- relays to a sub-agent, its id minted by the service, its number the next
-- of the identity, whether it interrupts the running answer, and the child
-- session whose sub-agent it is sent to, NULL for the main agent, in the
-- transaction that locked the session's row.
INSERT INTO chat_queued_message (id, session_id, text, interrupt, child_session_id)
VALUES ({{id:uuid}}, {{session_id:uuid}}, {{text:text}}, {{interrupt:boolean}}, {{child_session_id}})
