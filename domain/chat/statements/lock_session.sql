--| tier: standard
-- Moves one session's last activity to now as a person's message reaches
-- it, within the context named with it, and locks its row for the rest of
-- the message's transaction. A lease holder's take of the queue locks the
-- same row first, so a message's take of the lease or its queuing and a
-- holder's last look at the queue before it releases the lease run one
-- after the other, and no message is queued behind a released lease. It
-- changes no row when the session does not exist there, or is a child
-- session, which takes no message.
UPDATE chat_session SET active_at = CURRENT_TIMESTAMP
WHERE id = {{id:uuid}} AND context_id = {{context_id:uuid}} AND parent_session_id IS NULL
