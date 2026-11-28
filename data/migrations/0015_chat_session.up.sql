-- The chat sessions: each belongs to one context and is deleted with it,
-- by cascade, when the context or the subtree above it is deleted. A
-- session keeps whether it is saved, the time it was last active, which
-- the sessions' reclaimer reads to find an idle session, and the lease an
-- answer in progress holds on it: the holder and the time the lease
-- expires, both NULL while no answer holds it. The index on the context
-- serves the paged read of a context's sessions; the index on the last
-- activity serves the reclaimer.
CREATE TABLE chat_session (
  id uuid NOT NULL,
  context_id uuid NOT NULL,
  saved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  active_at timestamptz NOT NULL DEFAULT now(),
  lease_holder text,
  lease_expires_at timestamptz,
  CONSTRAINT pk_chat_session PRIMARY KEY (id),
  CONSTRAINT fk_chat_session_context FOREIGN KEY (context_id) REFERENCES context (id) ON DELETE CASCADE,
  CONSTRAINT cc_chat_session_lease CHECK ((lease_holder IS NULL) = (lease_expires_at IS NULL)),
  CONSTRAINT cc_chat_session_lease_holder CHECK (lease_holder <> '')
);

CREATE INDEX ix_chat_session_context_id ON chat_session (context_id, id);

CREATE INDEX ix_chat_session_active_at ON chat_session (active_at);
