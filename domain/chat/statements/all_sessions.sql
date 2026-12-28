--| tier: standard
--| key: id
--| field: id uuid not null
--| field: active_at timestamp with time zone not null
-- The sessions of every context, as the read of them all returns each,
-- child sessions left out: the session, and whether a call of it waits on
-- a person's decision, its own or one of a paused child session, a
-- sub-agent's, as the pending read counts them. The SELECT list is the
-- scan order; context_paths reads the paths of a page's contexts beside
-- it. ix_chat_session_recent serves the order of the last activity, and
-- ix_chat_interaction_pending the calls.
SELECT s.id, s.context_id, s.name, s.saved, s.created_at, s.active_at,
  (
    EXISTS (SELECT 1 FROM chat_interaction i WHERE i.session_id = s.id AND i.decision IS NULL)
    OR EXISTS (
      SELECT 1 FROM chat_session k JOIN chat_interaction i ON i.session_id = k.id
      WHERE k.parent_session_id = s.id AND k.status = 'paused' AND i.decision IS NULL
    )
  ) AS needs_decision
FROM chat_session s
WHERE s.parent_session_id IS NULL
