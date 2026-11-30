--| tier: standard
-- The ancestor walk read whole: one context and every context above it up
-- to the root, each as the read returns it, by adjacency up from the
-- context, in no stated order. UNION, not UNION ALL, discards a context
-- the walk has visited, so the walk terminates on a cycle in the tree.
WITH RECURSIVE up (id, parent_id, name, kind, filter, created_at) AS (
    SELECT c.id, c.parent_id, c.name, c.kind, c.filter, c.created_at FROM context c WHERE c.id = {{id:uuid}}
  UNION
    SELECT c.id, c.parent_id, c.name, c.kind, c.filter, c.created_at FROM context c JOIN up u ON c.id = u.parent_id
)
SELECT id, parent_id, name, kind, filter, created_at FROM up
