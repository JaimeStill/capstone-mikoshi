--| tier: standard
-- Takes the lease of one session, within the context named with it, for
-- the holder until lease from now, on the database's clock, when no lease
-- holds the session or its lease has expired, as a dead replica's does.
-- It changes no row when the session does not exist there or a live lease
-- holds it; the row's lock makes two takes of one session take it once.
UPDATE chat_session
SET lease_holder = {{holder:text}}, lease_expires_at = CURRENT_TIMESTAMP + {{lease:interval}}
WHERE id = {{id:uuid}} AND context_id = {{context_id:uuid}}
  AND (lease_expires_at IS NULL OR lease_expires_at <= CURRENT_TIMESTAMP)
