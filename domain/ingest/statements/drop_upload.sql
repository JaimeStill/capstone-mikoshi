--| tier: standard
-- Deletes the kept upload of one content under one processing profile,
-- in the transaction that writes its ingest record, which settles the
-- submission.
DELETE FROM ingest_upload WHERE sha256 = {{sha256}} AND profile = {{profile}}
