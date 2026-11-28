--| tier: standard
-- The queued messages of one session, in the order they arrived, as the
-- session read and the lease holder's take of the queue read them.
SELECT id, text, queued_at FROM chat_queued_message
WHERE session_id = {{session_id:uuid}}
ORDER BY seq
