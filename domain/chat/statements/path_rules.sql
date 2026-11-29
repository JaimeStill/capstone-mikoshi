--| tier: standard
-- The ancestor walk, with the rules: each context on the chain from one
-- context up to the root, the context included, at its depth, 0 for the
-- context itself, with each rule attached to it, or one row of NULL rule
-- columns for a context with none, nearest first and, within a context,
-- in the order the rules were added. No row is an unknown context. It
-- serves both the read of a context's rules and the policy check of a
-- tool call in a session of the context. UNION, not UNION ALL, discards a
-- row the walk has produced, and the depth stops at the number of
-- contexts, so the walk terminates on a cycle in the tree.
WITH RECURSIVE up (id, parent_id, depth) AS (
    SELECT c.id, c.parent_id, 0 FROM context c WHERE c.id = {{context_id:uuid}}
  UNION
    SELECT c.id, c.parent_id, u.depth + 1 FROM context c JOIN up u ON c.id = u.parent_id
    WHERE u.depth < (SELECT COUNT(*) FROM context)
)
SELECT u.id AS context_id, u.depth, r.id, r.tool, r.argument, r.argument_values, r.effect, r.created_at
FROM up u LEFT JOIN chat_rule r ON r.context_id = u.id
ORDER BY u.depth, r.id
