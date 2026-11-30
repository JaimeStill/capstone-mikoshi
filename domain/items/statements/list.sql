--| tier: standard
--| key: id
--| field: id uuid not null
--| field: route text not null
--| field: kind text
--| field: duration double precision
-- Every item, as the read returns each, contexts the ids of the explicit
-- contexts it is placed in, the earliest reference first. The SELECT list
-- is the scan order. route, kind, and duration are the fields a filter may name.
SELECT id, type, name, media_type, sha256, size, route, kind, duration, created_at,
  COALESCE(
    (SELECT JSON_ARRAYAGG(p.context_id ORDER BY p.created_at, p.context_id) FROM context_item p WHERE p.item_id = item.id),
    JSON_ARRAY()
  ) AS contexts
FROM item
