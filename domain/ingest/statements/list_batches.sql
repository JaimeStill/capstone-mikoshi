--| tier: standard
-- The headers of the batches committed for one content's ingest record
-- under one processing profile and its job, every attempt's, in sequence
-- order: each batch's batchdigest and batchchunks, which a tally folds
-- into the job's manifest.
SELECT digest, chunks FROM ingest_batch
WHERE sha256 = {{sha256}} AND profile = {{profile}} AND job_id = {{job_id:uuid}}
ORDER BY sequence
