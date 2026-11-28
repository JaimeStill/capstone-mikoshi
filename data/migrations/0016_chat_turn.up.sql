-- The turns of each chat session, one per committed model call, numbered
-- from 1 in the order they were appended. A turn holds its items as one
-- JSON array: the items added ahead of the call, its output, and its
-- tools' outputs, in session order. A turn lives only as long as its
-- session, and is deleted with it by cascade.
CREATE TABLE chat_turn (
  session_id uuid NOT NULL,
  seq integer NOT NULL,
  items jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_chat_turn PRIMARY KEY (session_id, seq),
  CONSTRAINT fk_chat_turn_session FOREIGN KEY (session_id) REFERENCES chat_session (id) ON DELETE CASCADE,
  CONSTRAINT cc_chat_turn_seq CHECK (seq >= 1),
  CONSTRAINT cc_chat_turn_items CHECK (jsonb_typeof(items) = 'array')
);
