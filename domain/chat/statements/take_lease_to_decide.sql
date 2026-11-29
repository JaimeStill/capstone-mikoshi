--| tier: standard
-- Takes the lease of one session, within the context named with it, for
-- a person's response to its pending calls, for the holder until lease
-- from now, on the database's clock, when no lease holds the session or
-- its lease has expired, in the transaction that locked the session's row
-- and read its pending calls. It changes no row when a live lease holds
-- the session.
UPDATE chat_session
SET lease_holder = {{holder:text}}, lease_expires_at = CURRENT_TIMESTAMP + {{lease:interval}}
WHERE id = {{id:uuid}} AND context_id = {{context_id:uuid}}
  AND (lease_expires_at IS NULL OR lease_expires_at <= CURRENT_TIMESTAMP)
