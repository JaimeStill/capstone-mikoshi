-- The follow of an ingest record's Bunrei job: the stream sequence of the
-- last job event the follow handled, 0 before the first, from which a
-- follower that replaces another resumes; and the embedding space and the
-- chunker the job's latest attempt resolved to at its started event, NULL
-- until one starts, under which its batches' chunks and embeddings are
-- written.
ALTER TABLE ingest
  ADD COLUMN follow_cursor bigint NOT NULL DEFAULT 0,
  ADD COLUMN space integer,
  ADD COLUMN chunker integer,
  ADD CONSTRAINT fk_ingest_space FOREIGN KEY (space) REFERENCES embedding_space (id),
  ADD CONSTRAINT fk_ingest_chunker FOREIGN KEY (chunker) REFERENCES chunker (id),
  ADD CONSTRAINT cc_ingest_follow_cursor CHECK (follow_cursor >= 0),
  ADD CONSTRAINT cc_ingest_resolution CHECK ((space IS NULL) = (chunker IS NULL));
