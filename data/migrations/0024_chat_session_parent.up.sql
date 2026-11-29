-- Adds each chat session's parent: a child session is the sub-agent of a
-- bound analysis, run for one function call of its parent session, under
-- the analysis's target context. A child keeps its parent's session and
-- the id of the call it runs for, both NULL for a session a person
-- created, and is deleted with its parent by cascade; one call has one
-- child. The unique constraint's index serves the read of a call's child
-- and the parent's cascade.
ALTER TABLE chat_session
  ADD COLUMN parent_session_id uuid,
  ADD COLUMN parent_call_id text,
  ADD CONSTRAINT fk_chat_session_parent FOREIGN KEY (parent_session_id) REFERENCES chat_session (id) ON DELETE CASCADE,
  ADD CONSTRAINT uq_chat_session_parent_call UNIQUE (parent_session_id, parent_call_id),
  ADD CONSTRAINT cc_chat_session_parent CHECK ((parent_session_id IS NULL) = (parent_call_id IS NULL)),
  ADD CONSTRAINT cc_chat_session_parent_call_id CHECK (parent_call_id <> '');
