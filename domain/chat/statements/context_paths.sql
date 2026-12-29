--| tier: standard
-- The paths of the contexts named by context_ids, the ancestor walk from
-- each: one row per context of each path, of naming the context whose path
-- it is, from the root down to it. A context that doesn't exist has no
-- row. UNION, not UNION ALL, discards a row the walk has produced, and
-- the depth stops at the number of contexts, so the walk terminates on a
-- cycle in the tree.
WITH RECURSIVE up (of, id, parent_id, name, depth) AS (
    SELECT c.id, c.id, c.parent_id, c.name, 0 FROM context c
    WHERE c.id IN (SELECT n.id FROM UNNEST({{context_ids:uuid ARRAY}}) AS n (id))
  UNION
    SELECT u.of, c.id, c.parent_id, c.name, u.depth + 1 FROM context c JOIN up u ON c.id = u.parent_id
    WHERE u.depth < (SELECT COUNT(*) FROM context)
)
SELECT of, id, name FROM up
ORDER BY of, depth DESC
