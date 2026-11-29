--| tier: standard
-- Pauses one running child session, whose sub-agent stopped at calls that
-- wait on a person's decision, in the transaction after the turn that
-- stored them committed: its run has not ended, so it keeps no end. It
-- changes no row for a child that is not running or a session a person
-- created.
UPDATE chat_session SET status = 'paused'
WHERE id = {{id:uuid}} AND parent_session_id IS NOT NULL AND status = 'running'
