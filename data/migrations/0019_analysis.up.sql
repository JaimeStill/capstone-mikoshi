-- The origin of each analysis item, one row per analysis, keyed by its
-- item and deleted with it by cascade. An origin keeps the context, the
-- chat session, and the model the analysis came from, and the citations
-- its content carries, as one JSON array in the chat citations' shape,
-- each a handle and its occurrences. A saved answer keeps its turn's
-- number, the person's messages as a JSON array of strings, and the
-- system prompt; an extraction keeps no turn, and keeps its instruction
-- and the JSON Schema its output follows. The context, session, and
-- cited items are plain values with no foreign key, so deleting any of
-- them leaves the analysis whole.
CREATE TABLE analysis (
  item_id uuid NOT NULL,
  context_id uuid NOT NULL,
  session_id uuid NOT NULL,
  turn_seq integer,
  model text NOT NULL,
  system_prompt text,
  messages jsonb,
  instruction text,
  output_schema jsonb,
  citations jsonb NOT NULL,
  CONSTRAINT pk_analysis PRIMARY KEY (item_id),
  CONSTRAINT fk_analysis_item FOREIGN KEY (item_id) REFERENCES item (id) ON DELETE CASCADE,
  CONSTRAINT cc_analysis_turn_seq CHECK (turn_seq >= 1),
  CONSTRAINT cc_analysis_model CHECK (model <> ''),
  CONSTRAINT cc_analysis_messages CHECK (jsonb_typeof(messages) = 'array'),
  CONSTRAINT cc_analysis_citations CHECK (jsonb_typeof(citations) = 'array'),
  CONSTRAINT cc_analysis_origin CHECK (
    (turn_seq IS NOT NULL AND messages IS NOT NULL AND system_prompt IS NOT NULL AND instruction IS NULL AND output_schema IS NULL)
    OR (turn_seq IS NULL AND messages IS NULL AND system_prompt IS NULL AND instruction IS NOT NULL AND output_schema IS NOT NULL)
  )
);
