--| tier: standard
-- The ids of the sessions of the contexts named, child sessions among
-- them, as the history tool reads them to return the decisions made in
-- its context's subtree. ix_chat_session_context_id serves the read.
SELECT id FROM chat_session
WHERE context_id IN ({{context_ids...:uuid}})
