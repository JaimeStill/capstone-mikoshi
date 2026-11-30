--| tier: standard
-- The file item the given content and name identify, as the read returns
-- it, unless the upload with the given id created it.
SELECT id, type, name, media_type, sha256, size, route, kind, duration, created_at,
  COALESCE(
    (SELECT JSON_ARRAYAGG(p.context_id ORDER BY p.created_at, p.context_id) FROM context_item p WHERE p.item_id = item.id),
    JSON_ARRAY()
  ) AS contexts
FROM item
WHERE type = 'file' AND sha256 = {{sha256}} AND name = {{name}} AND upload_id <> {{upload_id}}
