-- The active embedding space, the one search ranks its nearest neighbours
-- in: a flag on each space, with space 1 active. The unique partial index
-- over the active rows holds at most one space active at a time (a
-- partial index is a native form of PostgreSQL; another engine holds the
-- rule with a filtered unique index or a single-row pointer table).
-- See https://github.com/JaimeStill/capstone-data-intelligence/blob/main/context/chunks.md#embedding-space
ALTER TABLE embedding_space ADD COLUMN active boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX uq_embedding_space_active ON embedding_space (active) WHERE active;

UPDATE embedding_space SET active = true WHERE id = 1;
