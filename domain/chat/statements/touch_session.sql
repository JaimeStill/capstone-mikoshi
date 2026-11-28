--| tier: standard
-- Moves one session's last activity to now, in the transaction that
-- appends its turn, and locks its row for the rest of that transaction,
-- so two appends to one session number their turns in turn. It changes
-- no row when the session does not exist.
UPDATE chat_session SET active_at = CURRENT_TIMESTAMP WHERE id = {{id:uuid}}
