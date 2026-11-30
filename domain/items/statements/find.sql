--| tier: standard
-- One item by its id, as the read returns it: its columns, and contexts,
-- the ids of the explicit contexts it is placed in as a JSON array, the
-- earliest reference first and an empty array for none. The create's
-- returning reads find_created instead.
SELECT id, type, name, media_type, sha256, size, route, kind, duration, created_at,
  COALESCE(
    (SELECT JSON_ARRAYAGG(p.context_id ORDER BY p.created_at, p.context_id) FROM context_item p WHERE p.item_id = item.id),
    JSON_ARRAY()
  ) AS contexts
FROM item WHERE id = {{id:uuid}}
