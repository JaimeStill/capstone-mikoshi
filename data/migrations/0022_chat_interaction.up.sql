-- The chat's interactions: each a tool call of an answer that the policy
-- asked a person to decide, stored in the transaction that commits the
-- turn whose model call made it, and decided by the person's response,
-- which resumes the answer. An interaction keeps its session, the turn
-- holding the call, its place among the turn's pending calls, the call's
-- id, its tool, and its arguments, the text of a JSON object after the
-- tool's normalizing step, kept as written. An interaction is pending
-- while its decision is NULL. Its decision, approve or deny, is recorded
-- with the person's note, the id of the response that decided it, the
-- time it was decided, the id of the request that carried the response,
-- and the allow rule an always approval wrote, in the transaction that
-- commits the decided calls' outputs. The approver is NULL until requests
-- carry an identity. An interaction lasts as long as its turn, and is
-- deleted with its session by cascade, with no expiry of its own. The
-- index on the session, the turn, and the place serves the read of a
-- session's pending calls in order and the foreign key.
CREATE TABLE chat_interaction (
  id uuid NOT NULL,
  session_id uuid NOT NULL,
  turn_seq integer NOT NULL,
  position integer NOT NULL,
  call_id text NOT NULL,
  tool text NOT NULL,
  arguments text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decision text,
  note text,
  decision_id uuid,
  decided_at timestamptz,
  request_id text,
  rule_id uuid,
  approver text,
  CONSTRAINT pk_chat_interaction PRIMARY KEY (id),
  CONSTRAINT fk_chat_interaction_turn FOREIGN KEY (session_id, turn_seq) REFERENCES chat_turn (session_id, seq) ON DELETE CASCADE,
  CONSTRAINT cc_chat_interaction_position CHECK (position >= 0),
  CONSTRAINT cc_chat_interaction_call_id CHECK (call_id <> ''),
  CONSTRAINT cc_chat_interaction_tool CHECK (tool <> ''),
  CONSTRAINT cc_chat_interaction_arguments CHECK (jsonb_typeof(arguments::jsonb) = 'object'),
  CONSTRAINT cc_chat_interaction_decision CHECK (decision IN ('approve', 'deny')),
  CONSTRAINT cc_chat_interaction_decided CHECK ((decision IS NULL) = (decision_id IS NULL) AND (decision IS NULL) = (decided_at IS NULL)),
  CONSTRAINT cc_chat_interaction_rule CHECK (rule_id IS NULL OR decision = 'approve')
);

CREATE INDEX ix_chat_interaction_session ON chat_interaction (session_id, turn_seq, position);
