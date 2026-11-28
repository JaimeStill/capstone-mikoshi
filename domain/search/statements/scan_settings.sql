--| tier: native
--| native: pgvector — the hnsw.ef_search and hnsw.iterative_scan settings, set for the rest of the transaction through PostgreSQL's set_config with is_local true, the form of SET LOCAL that takes parameters. Port: an engine without pgvector's HNSW scan has no such settings, and its nearest-neighbour statement states its own search breadth.
--| transaction: required
-- Sets the HNSW scan's candidate list size, ef_search, and its iterative
-- scan mode, iterative_scan, for the rest of the search's transaction, so
-- the nearest-neighbour statement that follows reads under the configured
-- search policy.
SELECT set_config('hnsw.ef_search', {{ef_search:text}}, true), set_config('hnsw.iterative_scan', {{iterative_scan:text}}, true)
