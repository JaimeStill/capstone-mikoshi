--| tier: standard
-- The registered embedding spaces' identities: each space's ID, its
-- capability, served model, document-convention settings, and dimensions,
-- which an attempt's resolved profile matches.
SELECT id, capability, served_model, settings, dimensions FROM embedding_space ORDER BY id
