--| tier: standard
-- Renews the holder's lease of one session until lease from now, on the
-- database's clock, ahead of a model call or as its answer ends, and
-- locks the session's row for the rest of the transaction, in which the
-- holder takes the session's queued messages. It changes no row when the
-- holder no longer holds the lease.
UPDATE chat_session SET lease_expires_at = CURRENT_TIMESTAMP + {{lease:interval}}
WHERE id = {{id:uuid}} AND lease_holder = {{holder:text}}
