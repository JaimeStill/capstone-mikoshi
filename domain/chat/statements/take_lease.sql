--| tier: standard
-- Takes the lease of one session, within the context named with it, for
-- the holder until lease from now, on the database's clock, when no lease
-- holds the session or its lease has expired, and no call pending a
-- person's decision holds the answer back: none of the session's own, and
-- none of a paused child session, as the pending read counts them, so a
-- message never starts an answer the model cannot be called for. It
-- changes no row when the session does not exist there, a live lease holds
-- it, or a call is pending; the row's lock makes two takes of one session
-- take it once.
UPDATE chat_session
SET lease_holder = {{holder:text}}, lease_expires_at = CURRENT_TIMESTAMP + {{lease:interval}}
WHERE id = {{id:uuid}} AND context_id = {{context_id:uuid}}
  AND (lease_expires_at IS NULL OR lease_expires_at <= CURRENT_TIMESTAMP)
  AND NOT EXISTS (
    SELECT 1 FROM chat_interaction i
    JOIN chat_session s ON s.id = i.session_id
    WHERE i.decision IS NULL
      AND (s.id = {{id:uuid}} OR (s.parent_session_id = {{id:uuid}} AND s.status = 'paused'))
  )
