-- The messages a person sent to a chat session, each queued until a model
-- call takes it and the turn holding it commits. The lease holder takes
-- the queue ahead of each model call, marking each message with its
-- holder; the transaction that appends the call's turn deletes the
-- messages it took. A call that is cancelled or fails leaves them queued,
-- in the order they arrived, for the session's next answer, and the
-- session read omits a message while the holder that took it holds the
-- session's lease. A message is deleted with its session by cascade. Its
-- number, an identity, orders a session's queue in the order its messages
-- arrived; the unique constraint's index on the session and the number
-- serves the read of a session's queue in that order.
CREATE TABLE chat_queued_message (
  seq bigint GENERATED ALWAYS AS IDENTITY,
  id uuid NOT NULL,
  session_id uuid NOT NULL,
  text text NOT NULL,
  holder text,
  queued_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_chat_queued_message PRIMARY KEY (id),
  CONSTRAINT uq_chat_queued_message_seq UNIQUE (session_id, seq),
  CONSTRAINT fk_chat_queued_message_session FOREIGN KEY (session_id) REFERENCES chat_session (id) ON DELETE CASCADE,
  CONSTRAINT cc_chat_queued_message_text CHECK (text <> '')
);
