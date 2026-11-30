--| tier: native
--| native: postgres — INSERT ... ON CONFLICT DO UPDATE on the embedding's key, so an embedding any content's batch wrote is kept and a replay adds no row, but a vector replaces an error; and pgvector — the CAST of each vector's text to the untyped vector type. Port: an engine must insert each row unless its key exists and update it otherwise, atomically (SQL Server: MERGE with HOLDLOCK; MySQL 8: INSERT ... ON DUPLICATE KEY UPDATE), and store the vector as its vector store takes it.
-- Writes the embeddings of a batch's chunks in one space, one per chunk
-- text, each given as the chunk text's SHA-256 and either its vector, as
-- pgvector's text form, or the error the space's endpoint returned. An
-- embedding already written is left as it is, unless it holds an error
-- and the batch a vector, which replaces it.
INSERT INTO embedding (chunk_text_sha256, space, embedding, error)
SELECT e.chunk_text_sha256, {{space:integer}}, CAST(e.vector_text AS vector), e.error
FROM UNNEST({{text_sha256s:text ARRAY}}, {{vectors:text ARRAY}}, {{errors:text ARRAY}})
  AS e (chunk_text_sha256, vector_text, error)
ON CONFLICT (chunk_text_sha256, space) DO UPDATE
SET embedding = EXCLUDED.embedding, error = NULL
WHERE embedding.embedding IS NULL AND EXCLUDED.embedding IS NOT NULL
