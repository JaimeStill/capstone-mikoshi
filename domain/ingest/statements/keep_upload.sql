--| tier: native
--| native: postgres — INSERT ... ON CONFLICT DO UPDATE on the content and profile, so an upload that replaces one Bunrei no longer holds overwrites it. Port: an engine must insert the row unless its key exists and update it otherwise, atomically (SQL Server: MERGE with HOLDLOCK; MySQL 8: INSERT ... ON DUPLICATE KEY UPDATE).
-- Keeps the completed Bunrei upload of one content under one processing
-- profile, before its submission queues it with CompleteUpload, replacing
-- any upload kept before.
INSERT INTO ingest_upload (sha256, profile, upload_id)
VALUES ({{sha256}}, {{profile}}, {{upload_id:uuid}})
ON CONFLICT (sha256, profile) DO UPDATE
SET upload_id = EXCLUDED.upload_id, created_at = now()
