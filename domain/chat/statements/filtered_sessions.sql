--| tier: native
--| native: postgres — LIKE ALL over an array, which matches a session's names against every pattern while folding their case once. Port: one LIKE for each pattern, or NOT EXISTS over the patterns.
--| key: id
--| field: id uuid not null
--| field: active_at timestamp with time zone not null
-- The sessions of every context, as all_sessions returns them, that a
-- context and words leave. context_id leaves the sessions of it and of
-- every context beneath it, and null those of all. patterns, one LIKE
-- pattern for each word, leave the sessions whose name and whose contexts'
-- names, taken together, match each of them in any case; none leaves all.
-- The first context of a path is every session's, so its name isn't among
-- them. It is a statement of its own because the join keeps a read from
-- ix_chat_session_recent, which the read of all is served by.
--
-- place holds the names of each context's path, walked down from the
-- context with no parent, its depth stopped as context_paths stops its
-- own; it is empty without a pattern. down is the subtree, as the
-- contexts' own read walks it.
WITH RECURSIVE place (id, names, depth) AS (
    SELECT c.id, CAST('' AS text), 0 FROM context c
    WHERE c.parent_id IS NULL AND CARDINALITY({{patterns:text ARRAY}}) > 0
  UNION ALL
    SELECT c.id, p.names || ' ' || c.name, p.depth + 1 FROM context c JOIN place p ON c.parent_id = p.id
    WHERE p.depth < (SELECT COUNT(*) FROM context)
), down (id) AS (
    SELECT c.id FROM context c WHERE c.id = {{context_id:uuid}}
  UNION
    SELECT c.id FROM context c JOIN down d ON c.parent_id = d.id
)
SELECT s.id, s.context_id, s.name, s.saved, s.created_at, s.active_at,
  (
    EXISTS (SELECT 1 FROM chat_interaction i WHERE i.session_id = s.id AND i.decision IS NULL)
    OR EXISTS (
      SELECT 1 FROM chat_session k JOIN chat_interaction i ON i.session_id = k.id
      WHERE k.parent_session_id = s.id AND k.status = 'paused' AND i.decision IS NULL
    )
  ) AS needs_decision
FROM chat_session s LEFT JOIN place p ON p.id = s.context_id
WHERE s.parent_session_id IS NULL
  AND ({{context_id:uuid}} IS NULL OR s.context_id IN (SELECT d.id FROM down d))
  AND LOWER(COALESCE(s.name, '') || COALESCE(p.names, '')) LIKE ALL (ARRAY(
    SELECT LOWER(n.pattern) FROM UNNEST({{patterns:text ARRAY}}) AS n (pattern)
  ))
