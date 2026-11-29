-- The chat's tool rules: each attaches to one context and applies to the
-- agent's tool calls in every session of the context's subtree, and is
-- deleted with the context, by cascade, when the context or the subtree
-- above it is deleted. A rule names a tool, its effect on the tool's
-- calls, allow, deny, or ask, and, to match only some of them, an argument
-- the tool declares and the argument's values, a non-empty JSON array of
-- strings; a rule without an argument matches every call of the tool. A
-- rule is never updated: it is added and removed. The index on the context
-- serves the walk that reads the rules on a context's path to the root.
CREATE TABLE chat_rule (
  id uuid NOT NULL,
  context_id uuid NOT NULL,
  tool text NOT NULL,
  argument text,
  argument_values jsonb,
  effect text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_chat_rule PRIMARY KEY (id),
  CONSTRAINT fk_chat_rule_context FOREIGN KEY (context_id) REFERENCES context (id) ON DELETE CASCADE,
  CONSTRAINT cc_chat_rule_tool CHECK (tool <> ''),
  CONSTRAINT cc_chat_rule_argument CHECK (argument <> ''),
  CONSTRAINT cc_chat_rule_values CHECK ((argument IS NULL) = (argument_values IS NULL)),
  CONSTRAINT cc_chat_rule_values_list CHECK (jsonb_typeof(argument_values) = 'array' AND jsonb_array_length(argument_values) > 0),
  CONSTRAINT cc_chat_rule_effect CHECK (effect IN ('allow', 'deny', 'ask'))
);

CREATE INDEX ix_chat_rule_context_id ON chat_rule (context_id, id);
