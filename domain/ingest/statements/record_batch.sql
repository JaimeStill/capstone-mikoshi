--| tier: standard
-- Records the header of one bunrei.job.batch event committed for one
-- content's ingest record under one processing profile: the job, the
-- event's jobsequence, its batchdigest, and its batchchunks.
INSERT INTO ingest_batch (sha256, profile, job_id, sequence, digest, chunks)
VALUES ({{sha256}}, {{profile}}, {{job_id:uuid}}, {{sequence:bigint}}, {{digest}}, {{chunks:integer}})
