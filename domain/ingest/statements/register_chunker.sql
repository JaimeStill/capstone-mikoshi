--| tier: native
--| native: postgres — INSERT ... ON CONFLICT DO NOTHING on the chunker's identity, so a chunker another follow registered first is kept rather than refused. Port: an engine must insert a row unless its unique key exists, atomically (SQL Server: MERGE with HOLDLOCK; MySQL 8: INSERT IGNORE).
-- Registers a chunker by its identity, its splitter's model and settings,
-- unless it is registered already; find_chunker reads its ID.
INSERT INTO chunker (model, settings) VALUES ({{model}}, {{settings}})
ON CONFLICT (model, settings) DO NOTHING
