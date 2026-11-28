--| tier: standard
-- Renews the holder's lease of one session until lease from now, on the
-- database's clock, ahead of a model call, as a call's turn is appended,
-- or as its answer ends, and locks the session's row for the rest of the
-- transaction, in which the holder takes or reads the session's queue, or
-- deletes the messages the turn took. It changes no row when the holder
-- no longer holds the lease.
UPDATE chat_session SET lease_expires_at = CURRENT_TIMESTAMP + {{lease:interval}}
WHERE id = {{id:uuid}} AND lease_holder = {{holder:text}}
