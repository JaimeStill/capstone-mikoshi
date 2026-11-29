--| tier: standard
-- The queued messages of one session, in the order they arrived, as the
-- lease holder's take of the queue reads them, those an earlier holder took
-- among them.
SELECT id, text, interrupt, queued_at FROM chat_queued_message
WHERE session_id = {{session_id:uuid}}
ORDER BY seq
