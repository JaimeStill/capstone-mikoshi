--| tier: standard
-- Inserts one content's ingest record under one processing profile, once
-- Bunrei has taken or refused its submission: its state, the job Bunrei
-- queued, NULL for a refusal, and the refusal, NULL for a job. Its
-- creation and update times are the columns' defaults. A second record
-- for the content and profile is a unique violation.
INSERT INTO ingest (sha256, profile, state, job_id, error)
VALUES ({{sha256}}, {{profile}}, {{state}}, {{job_id:uuid}}, {{error}})
