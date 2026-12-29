--| tier: native
--| native: postgres — the statement_timeout and plan_cache_mode settings, set for the rest of the transaction through set_config with is_local true, the form of SET LOCAL that takes parameters. Port: the engine's own limit on a statement's time; one that has none ends the read by its context.
--| transaction: required
-- Ends each statement of the rest of the search's transaction that takes
-- longer than timeout, a number of milliseconds, at the engine, where a
-- limit of the caller's alone would leave it running; and has each planned
-- for its own words, since a plan made for any words walks the trigram
-- index for a word that has no trigram to look for.
SELECT set_config('statement_timeout', {{timeout:text}}, true), set_config('plan_cache_mode', 'force_custom_plan', true)
