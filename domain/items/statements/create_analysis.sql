--| tier: standard
-- Inserts the origin of one analysis, in the transaction that creates its
-- item: its context, session, turn, and model, the person's messages and
-- the system prompt of a saved answer, the instruction and schema of an
-- extraction, and its citations, each JSON value as its text.
INSERT INTO analysis (item_id, context_id, session_id, turn_seq, model, system_prompt, messages, instruction, output_schema, citations)
VALUES (
  {{item_id:uuid}}, {{context_id:uuid}}, {{session_id:uuid}}, {{turn_seq:integer}}, {{model}},
  {{system_prompt}}, {{messages}}, {{instruction}}, {{output_schema}}, {{citations}}
)
