--| tier: standard
--| returning: find_created
-- Inserts one item over the blob its SHA-256 names, its id minted by the
-- service, its duration the one the content's completed ingest record
-- under the processing profile holds, NULL for none, and its creation
-- time the column's default. A second item for one upload, or a second
-- file item of one content and name, is a unique violation.
INSERT INTO item (id, type, name, media_type, sha256, size, route, kind, upload_id, duration)
VALUES (
  {{id:uuid}}, {{type}}, {{name}}, {{media_type}}, {{sha256}}, {{size:bigint}}, {{route}}, {{kind}}, {{upload_id}},
  (SELECT g.duration FROM ingest g WHERE g.sha256 = {{sha256}} AND g.profile = {{profile}} AND g.state = 'completed')
)
