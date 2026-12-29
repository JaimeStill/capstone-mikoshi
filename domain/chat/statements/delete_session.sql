--| tier: standard
-- Deletes one session, within the context named with it, that no answer
-- holds, with its turns, queued messages, pending calls, and child
-- sessions with their held results, by cascade. It changes no row when
-- the session does not exist there, is a child session, or is under a
-- lease that has not expired; the row's lock puts it before or after a
-- message's take of the lease, never between.
DELETE FROM chat_session
WHERE id = {{id:uuid}} AND context_id = {{context_id:uuid}} AND parent_session_id IS NULL
  AND (lease_expires_at IS NULL OR lease_expires_at <= CURRENT_TIMESTAMP)
