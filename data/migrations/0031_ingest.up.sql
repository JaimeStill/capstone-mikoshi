-- The ingest records: one row per content, a blob's SHA-256 in lowercase
-- hex, and the Bunrei processing profile it was submitted under, written
-- once Bunrei has taken the content's submission, with the job it queued.
-- A row's state is where the content's ingest under the profile stands:
-- pending until its job's first attempt starts, running while the job
-- runs, then completed, incomplete, failed, or cancelled. A submission
-- Bunrei refused is failed with no job, and keeps the refusal as its
-- error. Content with no row reads as pending. The orphaned blobs'
-- reclaimer deletes a content's rows with its chunks.
CREATE TABLE ingest (
  sha256 text NOT NULL,
  profile text NOT NULL,
  state text NOT NULL,
  job_id uuid,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_ingest PRIMARY KEY (sha256, profile),
  CONSTRAINT cc_ingest_sha256 CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT cc_ingest_profile CHECK (profile <> ''),
  CONSTRAINT cc_ingest_state CHECK (state IN ('pending', 'running', 'completed', 'incomplete', 'failed', 'cancelled')),
  CONSTRAINT cc_ingest_job CHECK (job_id IS NOT NULL OR state = 'failed'),
  CONSTRAINT cc_ingest_error CHECK (error <> '')
);
