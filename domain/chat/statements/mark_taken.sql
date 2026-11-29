--| tier: standard
-- Marks the queued messages of one session that the lease holder takes
-- ahead of a model call, by their ids, with its holder, in the transaction
-- that renewed its lease and read the queue, so the rows it marks are rows
-- it read. A mark only hides a message from the session read while its
-- holder holds the lease; the message leaves the queue with the turn that
-- holds it.
UPDATE chat_queued_message SET holder = {{holder:text}}
WHERE session_id = {{session_id:uuid}} AND id IN ({{ids...:uuid}})
