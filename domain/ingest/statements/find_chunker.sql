--| tier: standard
-- The ID of the chunker registered under one identity, its splitter's
-- model and settings.
SELECT id FROM chunker WHERE model = {{model}} AND settings = {{settings}}
