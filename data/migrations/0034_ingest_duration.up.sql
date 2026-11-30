-- The duration of an ingest record's content, in seconds, as docproc's
-- media metadata of the input part gives it, NULL for content with none
-- or before its job's metadata output is handled. A matched completion
-- fills it on every item over the content, and an item created over
-- completed content carries it from creation.
ALTER TABLE ingest
  ADD COLUMN duration double precision,
  ADD CONSTRAINT cc_ingest_duration CHECK (duration >= 0);
