--| tier: standard
-- One item by its id, as the create returns it: the read's columns but
-- contexts, since a new item has no reference until the create places it,
-- after the insert.
SELECT id, type, name, media_type, sha256, size, route, kind, duration, created_at FROM item WHERE id = {{id:uuid}}
