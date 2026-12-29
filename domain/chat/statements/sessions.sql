--| tier: standard
--| key: id
--| field: id uuid not null
-- The sessions of one context, as the read returns each, its child
-- sessions, bound analyses' sub-agents, left out. The SELECT list is the
-- scan order. ix_chat_session_context_id serves the read by id within the
-- context.
SELECT id, context_id, name, saved, created_at, active_at FROM chat_session
WHERE context_id = {{context_id:uuid}} AND parent_session_id IS NULL
