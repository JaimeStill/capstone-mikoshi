--| tier: standard
-- The queued messages of one session, in the order they arrived, as the
-- lease holder's take of the queue reads them, those an earlier holder took
-- among them: each with the child session it is sent to and that child's
-- status, both NULL for a message to the main agent.
SELECT q.id, q.text, q.interrupt, q.queued_at, q.child_session_id, c.status
FROM chat_queued_message q
LEFT JOIN chat_session c ON c.id = q.child_session_id
WHERE q.session_id = {{session_id:uuid}}
ORDER BY q.seq
