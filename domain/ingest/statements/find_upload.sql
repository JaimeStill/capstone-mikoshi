--| tier: standard
-- The completed Bunrei upload of one content under one processing
-- profile whose submission is in doubt: the upload a submission kept
-- before it queued the upload with CompleteUpload, until the content's
-- ingest record is written.
SELECT upload_id FROM ingest_upload WHERE sha256 = {{sha256}} AND profile = {{profile}}
