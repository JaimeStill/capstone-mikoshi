--| tier: standard
-- The file item the given content and name identify, as the read returns
-- it, unless the upload with the given id created it.
SELECT id, type, name, media_type, sha256, size, route, kind, duration, created_at FROM item
WHERE type = 'file' AND sha256 = {{sha256}} AND name = {{name}} AND upload_id <> {{upload_id}}
