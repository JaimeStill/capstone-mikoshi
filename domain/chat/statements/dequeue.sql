--| tier: standard
-- Deletes the queued messages of one session that a model call took, by
-- their ids, in the transaction that appends the call's turn, once the
-- holder's renewal of its lease has locked the session's row. A message
-- leaves the queue only with the turn that holds it, so a call cancelled
-- or failed leaves the messages it took queued, in the order they
-- arrived, for the session's next answer; and a holder that lost its
-- lease deletes nothing, so a message is delivered once, whichever
-- replica holds the lease.
DELETE FROM chat_queued_message
WHERE session_id = {{session_id:uuid}} AND id IN ({{ids...:uuid}})
