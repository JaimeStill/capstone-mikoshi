-- The resumable uploads of content whose submission is in doubt: one row
-- per content, a blob's SHA-256, and Bunrei processing profile, naming
-- the completed Bunrei upload its submission is about to queue with
-- CompleteUpload, committed before that call, so a submission that rolls
-- back after Bunrei queued the job completes the same upload again on its
-- redelivery, and Bunrei answers the first job, rather than uploading the
-- content a second time. A row goes in the transaction that records the
-- content's ingest, and with its blob.
CREATE TABLE ingest_upload (
  sha256 text NOT NULL,
  profile text NOT NULL,
  upload_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_ingest_upload PRIMARY KEY (sha256, profile),
  CONSTRAINT fk_ingest_upload_blob FOREIGN KEY (sha256) REFERENCES blob (sha256) ON DELETE CASCADE,
  CONSTRAINT cc_ingest_upload_profile CHECK (profile <> '')
);
