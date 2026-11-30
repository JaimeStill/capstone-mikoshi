-- The batch headers of each ingest record's Bunrei job: one row per
-- bunrei.job.batch event committed, keyed by the job and the event's
-- jobsequence, which no attempt reuses, with its batchdigest and
-- batchchunks, so a tally of a job's rows in sequence order recomputes its
-- manifest. A row is written in its batch's transaction, and goes with its
-- ingest record.
CREATE TABLE ingest_batch (
  sha256 text NOT NULL,
  profile text NOT NULL,
  job_id uuid NOT NULL,
  sequence bigint NOT NULL,
  digest text NOT NULL,
  chunks integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_ingest_batch PRIMARY KEY (job_id, sequence),
  CONSTRAINT fk_ingest_batch_ingest FOREIGN KEY (sha256, profile)
    REFERENCES ingest (sha256, profile) ON DELETE CASCADE,
  CONSTRAINT cc_ingest_batch_sequence CHECK (sequence > 0),
  CONSTRAINT cc_ingest_batch_digest CHECK (digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT cc_ingest_batch_chunks CHECK (chunks >= 0)
);

CREATE INDEX ix_ingest_batch_ingest ON ingest_batch (sha256, profile);
