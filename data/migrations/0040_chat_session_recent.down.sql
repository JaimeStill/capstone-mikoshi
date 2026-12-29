DROP INDEX IF EXISTS ix_chat_interaction_pending;

CREATE INDEX ix_chat_session_active_at ON chat_session (active_at);

DROP INDEX IF EXISTS ix_chat_session_recent;
