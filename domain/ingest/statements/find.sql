--| tier: standard
-- One content's ingest record under one processing profile: its state,
-- the Bunrei job it was submitted as, and the refusal a failed submission
-- kept.
SELECT sha256, profile, state, job_id, error FROM ingest WHERE sha256 = {{sha256}} AND profile = {{profile}}
