--| tier: standard
-- Deletes the queued messages of one session once the lease holder has
-- read them, in the transaction that renewed its lease and so locked the
-- session's row. Every message is queued under that row's lock, so the
-- rows it deletes are the rows the holder read, and a message is taken
-- once, whichever replica holds the lease.
DELETE FROM chat_queued_message WHERE session_id = {{session_id:uuid}}
