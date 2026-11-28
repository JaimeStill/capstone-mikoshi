--| tier: standard
-- The active embedding space, the one the semantic ranking reads: its id,
-- its dimensions, its metric, and the prefix a query's text takes before
-- it is embedded. At most one space is active; when none is, the read
-- returns no row.
SELECT id, dimensions, metric, query_prefix FROM embedding_space WHERE active
