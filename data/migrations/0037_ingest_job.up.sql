-- The ingest records by their Bunrei job, so the event relay finds
-- whether a job in Bunrei's job stream is one Mikoshi submitted without
-- scanning every record.
CREATE INDEX ix_ingest_job_id ON ingest (job_id);
