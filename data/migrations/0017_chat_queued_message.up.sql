-- The messages a person sent to a chat session while another answer held
-- its lease. Each waits here until the lease holder takes it ahead of its
-- next model call, or, when the stream that would have taken it ended,
-- until the session's next answer takes it. A message is deleted when it
-- is taken, and with its session by cascade. Its number, an identity,
-- orders a session's queue in the order its messages arrived; the unique
-- constraint's index on the session and the number serves the read of a
-- session's queue in that order.
CREATE TABLE chat_queued_message (
  seq bigint GENERATED ALWAYS AS IDENTITY,
  id uuid NOT NULL,
  session_id uuid NOT NULL,
  text text NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_chat_queued_message PRIMARY KEY (id),
  CONSTRAINT uq_chat_queued_message_seq UNIQUE (session_id, seq),
  CONSTRAINT fk_chat_queued_message_session FOREIGN KEY (session_id) REFERENCES chat_session (id) ON DELETE CASCADE,
  CONSTRAINT cc_chat_queued_message_text CHECK (text <> '')
);
