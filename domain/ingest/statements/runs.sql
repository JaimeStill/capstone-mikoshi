--| tier: standard
-- The runs of one content's ingest under one processing profile, the
-- first submission's first and the latest retry's last, each with the
-- batches committed for its job and the chunks they hold. A job a retry
-- followed again has one count, which each of its runs reads.
SELECT r.retry, r.job_id, r.queued_at, r.started_at, r.attempt, r.processed_at, r.ended_at, r.outcome, r.error,
  (SELECT COUNT(*) FROM ingest_batch b WHERE b.sha256 = r.sha256 AND b.profile = r.profile AND b.job_id = r.job_id) AS batches,
  (SELECT COALESCE(SUM(b.chunks), 0) FROM ingest_batch b WHERE b.sha256 = r.sha256 AND b.profile = r.profile AND b.job_id = r.job_id) AS chunks
FROM ingest_run r
WHERE r.sha256 = {{sha256}} AND r.profile = {{profile}}
ORDER BY r.retry
