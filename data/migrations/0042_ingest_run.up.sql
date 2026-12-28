-- The runs of each content's ingest: one row for its first submission and
-- one for each retry, its retry the record's count of them when it began.
-- The ingest record says where the ingest stands; a run keeps when each of
-- its stages came, after the events that told of them have aged out of
-- their streams. queued_at is when the submission or the retry was made;
-- started_at when Bunrei first started the run's job, and attempt the
-- job's latest attempt; processed_at when Bunrei ended the job; and
-- ended_at when the ingest ended, with its outcome and, but for a
-- completed one, the reason. started_at and processed_at are Bunrei's
-- times and the others this database's, so no check orders them. The run
-- goes with its record.
--
-- Each record that exists has its latest run, with what the record holds:
-- the job, its end, and, when it was never retried, its submission. When
-- it started, when a retry began, and how the runs before it ended were
-- kept nowhere, and stay NULL or missing.
CREATE TABLE ingest_run (
  sha256 text NOT NULL,
  profile text NOT NULL,
  retry integer NOT NULL,
  job_id uuid,
  queued_at timestamptz,
  started_at timestamptz,
  attempt integer,
  processed_at timestamptz,
  ended_at timestamptz,
  outcome text,
  error text,
  CONSTRAINT pk_ingest_run PRIMARY KEY (sha256, profile, retry),
  CONSTRAINT fk_ingest_run_ingest FOREIGN KEY (sha256, profile)
    REFERENCES ingest (sha256, profile) ON DELETE CASCADE,
  CONSTRAINT cc_ingest_run_retry CHECK (retry >= 0),
  CONSTRAINT cc_ingest_run_outcome CHECK (outcome IN ('completed', 'incomplete', 'failed', 'cancelled')),
  CONSTRAINT cc_ingest_run_end CHECK ((ended_at IS NULL) = (outcome IS NULL)),
  CONSTRAINT cc_ingest_run_error CHECK (error IS NULL OR (error <> '' AND outcome IS NOT NULL))
);

INSERT INTO ingest_run (sha256, profile, retry, job_id, queued_at, ended_at, outcome, error)
SELECT sha256, profile, retries, job_id,
  CASE WHEN retries = 0 THEN created_at END,
  CASE WHEN state NOT IN ('pending', 'running') THEN updated_at END,
  CASE WHEN state NOT IN ('pending', 'running') THEN state END,
  CASE WHEN state NOT IN ('pending', 'running') THEN error END
FROM ingest;
