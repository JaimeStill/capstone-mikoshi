--| tier: standard
-- Releases the holder's lease of one session once its answer ends. It
-- changes no row when the holder no longer holds the lease.
UPDATE chat_session SET lease_holder = NULL, lease_expires_at = NULL
WHERE id = {{id:uuid}} AND lease_holder = {{holder:text}}
