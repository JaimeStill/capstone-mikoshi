--| tier: standard
-- Deletes the ingest records of one content, named by its SHA-256, under
-- every processing profile.
DELETE FROM ingest WHERE sha256 = {{sha256}}
