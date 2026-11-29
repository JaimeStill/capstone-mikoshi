-- Adds what a child session keeps across its parent's answers: the
-- instruction its latest run follows, which the analysis of a run that a
-- person's decisions resume records; and the results of its ended runs,
-- each the JSON object the main agent reads once a run ends, held from the
-- transaction that ends the run until the main agent's turn that takes it
-- commits, so a result that an answer cut off, ended with an error, or
-- stopped for a decision before delivering reaches the session's next
-- answer. A child that ends more than once before the main agent takes its
-- results holds each. The instruction is NULL for a session a person
-- created; a child already stored follows no recorded instruction and
-- holds no result. A result's id, minted by the service in time order,
-- orders a session's results in the order their runs ended; its index on
-- the child serves the read of a session's held results and the cascade
-- that deletes them with their child.
ALTER TABLE chat_session
  ADD COLUMN instruction text,
  ADD CONSTRAINT cc_chat_session_hold CHECK (parent_session_id IS NOT NULL OR instruction IS NULL);

CREATE TABLE chat_child_result (
  id uuid NOT NULL,
  session_id uuid NOT NULL,
  result text NOT NULL,
  CONSTRAINT pk_chat_child_result PRIMARY KEY (id),
  CONSTRAINT fk_chat_child_result_session FOREIGN KEY (session_id) REFERENCES chat_session (id) ON DELETE CASCADE
);

CREATE INDEX ix_chat_child_result_session ON chat_child_result (session_id);
