--| tier: standard
-- Marks the queued messages of one session with the lease holder that
-- takes them ahead of a model call, in the transaction that renewed its
-- lease and read the queue, so the rows it marks are the rows it read. A
-- mark only hides a message from the session read while its holder holds
-- the lease; the message leaves the queue with the turn that holds it.
UPDATE chat_queued_message SET holder = {{holder:text}} WHERE session_id = {{session_id:uuid}}
