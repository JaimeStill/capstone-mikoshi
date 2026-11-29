-- Adds what a child session keeps across its parent's answers: the
-- instruction its latest run follows, which the analysis of a run that a
-- person's decisions resume records; and its result, the JSON object the
-- main agent reads once the child ends, held while the main agent has not
-- taken it, as when the answer stopped for a decision after the child
-- ended, or the child was cut off, and NULL once the main agent's turn
-- that takes it commits. Both are NULL for a session a person created; a
-- child already stored follows no recorded instruction and holds no result.
ALTER TABLE chat_session
  ADD COLUMN instruction text,
  ADD COLUMN result text,
  ADD CONSTRAINT cc_chat_session_hold CHECK (
    parent_session_id IS NOT NULL OR (instruction IS NULL AND result IS NULL)
  );
