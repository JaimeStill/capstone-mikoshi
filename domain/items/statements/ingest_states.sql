--| tier: standard
-- The ingest state of each content named by digests, a list of SHA-256s,
-- under one processing profile: one row per content ingest has recorded,
-- none for content it has not.
SELECT sha256, state FROM ingest
WHERE profile = {{profile}}
  AND sha256 IN (SELECT d.sha256 FROM UNNEST({{digests:text ARRAY}}) AS d (sha256))
