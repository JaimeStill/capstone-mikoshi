-- Adds a bound analysis's sub-agent to its origin: the child session whose
-- sub-agent answered, and, for the answer of a sub-agent a relayed message
-- resumed, the analysis it continues, the child's analysis before the
-- resume, NULL when the child had saved none. Both are plain values with no
-- foreign key, as the origin's other ids are. Only a bound analysis names a
-- sub-agent, and only one that names its sub-agent continues another. A
-- bound analysis already stored takes its sub-agent from the child session
-- that holds it as its analysis.
ALTER TABLE analysis
  ADD COLUMN subagent_session_id uuid,
  ADD COLUMN continues uuid,
  ADD CONSTRAINT cc_analysis_subagent CHECK (
    (subagent_session_id IS NULL OR target_context_id IS NOT NULL)
    AND (continues IS NULL OR subagent_session_id IS NOT NULL)
  );

UPDATE analysis a SET subagent_session_id = c.id
FROM chat_session c
WHERE c.item_id = a.item_id AND c.parent_session_id IS NOT NULL;
