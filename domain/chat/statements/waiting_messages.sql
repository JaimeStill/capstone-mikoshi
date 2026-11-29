--| tier: standard
-- The queued messages of one session that wait for an answer, in the
-- order they arrived, as the session read lists them: each no answer has
-- taken, or one whose holder no longer holds the session's lease, as a
-- dropped stream's model call leaves the messages it took.
SELECT q.id, q.text, q.interrupt, q.queued_at FROM chat_queued_message q
JOIN chat_session s ON s.id = q.session_id
WHERE q.session_id = {{session_id:uuid}}
  AND (q.holder IS NULL OR q.holder IS DISTINCT FROM s.lease_holder)
ORDER BY q.seq
