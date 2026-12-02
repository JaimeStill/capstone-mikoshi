-- The creation time of Bunrei's job stream the follow of an ingest record
-- reads, as the stream's Info reports it, to the microsecond, recorded by
-- the record's first follow and NULL before it: the stream the follow's
-- cursor sequences belong to. Each later follow reads the job's subject
-- under it, so a follow that finds the stream recreated, at its start or
-- while it reads, ends the ingest failed rather than reading another
-- stream's sequences.
ALTER TABLE ingest
  ADD COLUMN follow_created timestamptz;
