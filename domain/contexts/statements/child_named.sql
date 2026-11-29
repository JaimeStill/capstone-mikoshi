--| tier: standard
-- The child of one context with the given name, as the read returns it:
-- one step of a path's resolution. The sibling-name constraint makes it
-- one row at most, and its index serves the read.
SELECT id, parent_id, name, kind, filter, created_at FROM context
WHERE parent_id = {{parent_id:uuid}} AND name = {{name:text}}
