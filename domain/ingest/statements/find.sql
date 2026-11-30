--| tier: standard
-- One content's ingest record under one processing profile: its state,
-- the Bunrei job it was submitted as, the refusal a failed submission
-- kept, the follow's cursor, and the embedding space and chunker the job's
-- latest attempt resolved to.
SELECT sha256, profile, state, job_id, error, follow_cursor, space, chunker FROM ingest WHERE sha256 = {{sha256}} AND profile = {{profile}}
