-- Adds each child session's run: its status, running, paused, finished,
-- stopped, or failed; the name of the analysis its sub-agent saves; the
-- analysis item it saved, NULL until it finishes and once the item is
-- deleted; when it started; and when it ended, NULL while it runs or
-- waits. All are NULL for a session a person created, and a child's
-- status and start are set. A child that is already stored took its
-- start from its creation and its name from its parent's call, NULL when
-- the call is not found; it is finished, ended at its last activity, when
-- an output answers its parent's call, and paused otherwise (jsonb
-- containment and the ->> operator are native forms of PostgreSQL;
-- another engine reads the turns' arrays with its own JSON functions).
ALTER TABLE chat_session
  ADD COLUMN status text,
  ADD COLUMN name text,
  ADD COLUMN item_id uuid,
  ADD COLUMN started_at timestamptz,
  ADD COLUMN ended_at timestamptz;

UPDATE chat_session s
SET status = CASE WHEN answered.done THEN 'finished' ELSE 'paused' END,
  started_at = s.created_at,
  ended_at = CASE WHEN answered.done THEN s.active_at END,
  name = (
    SELECT (e.item ->> 'arguments')::jsonb ->> 'name'
    FROM chat_turn t, jsonb_array_elements(t.items) AS e (item)
    WHERE t.session_id = s.parent_session_id AND t.seq = s.parent_turn_seq
      AND e.item @> jsonb_build_object('type', 'function_call', 'call_id', s.parent_call_id)
    LIMIT 1
  )
FROM (
  SELECT c.id, EXISTS (
    SELECT 1 FROM chat_turn t WHERE t.session_id = c.parent_session_id AND t.seq >= c.parent_turn_seq
      AND t.items @> jsonb_build_array(jsonb_build_object('type', 'function_call_output', 'call_id', c.parent_call_id))
  ) AS done
  FROM chat_session c WHERE c.parent_session_id IS NOT NULL
) AS answered
WHERE s.id = answered.id;

ALTER TABLE chat_session
  ADD CONSTRAINT fk_chat_session_item FOREIGN KEY (item_id) REFERENCES item (id) ON DELETE SET NULL,
  ADD CONSTRAINT cc_chat_session_status CHECK (status IN ('running', 'paused', 'finished', 'stopped', 'failed')),
  ADD CONSTRAINT cc_chat_session_child CHECK (
    (parent_session_id IS NULL) = (status IS NULL) AND (parent_session_id IS NULL) = (started_at IS NULL)
  ),
  ADD CONSTRAINT cc_chat_session_name CHECK (name <> '');
