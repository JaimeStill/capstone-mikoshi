DROP INDEX IF EXISTS uq_embedding_space_active;
ALTER TABLE embedding_space DROP COLUMN IF EXISTS active;
