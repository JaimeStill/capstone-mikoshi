-- The chat sessions in the order of their last activity, child sessions
-- left out: the read of every context's sessions pages back through it,
-- the latest active first, its id parting two active at one time, and the
-- sessions' reclaimer reads it forward from the longest idle. It takes
-- the place of the index on the last activity alone, which served the
-- reclaimer and held the child sessions neither reads. The index on the
-- interactions holds the calls pending a person's decision alone, so the
-- read finds whether a session waits on one without passing over every
-- call decided before (a partial index is a native form of PostgreSQL;
-- another engine holds each with a filtered index).
CREATE INDEX ix_chat_session_recent ON chat_session (active_at, id) WHERE parent_session_id IS NULL;

DROP INDEX IF EXISTS ix_chat_session_active_at;

CREATE INDEX ix_chat_interaction_pending ON chat_interaction (session_id) WHERE decision IS NULL;
