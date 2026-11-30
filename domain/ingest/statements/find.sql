--| tier: standard
-- One content's ingest record under one processing profile: its state,
-- the Bunrei job it was submitted as, the refusal a failed submission
-- kept, the follow's cursor, the embedding space and chunker the job's
-- latest attempt resolved to, and the content's duration.
SELECT sha256, profile, state, job_id, error, follow_cursor, space, chunker, duration FROM ingest WHERE sha256 = {{sha256}} AND profile = {{profile}}
