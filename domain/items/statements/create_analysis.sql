--| tier: standard
-- Inserts the origin of one analysis, in the transaction that creates its
-- item: its context, session, turn, and model, the person's messages and
-- the system prompt of a saved answer, the instruction and schema of an
-- extraction, the target, the instruction, the system prompt, and the
-- approval of a bound analysis, and its citations, each JSON value as its
-- text. The approver stays NULL.
INSERT INTO analysis (
  item_id, context_id, session_id, turn_seq, model, system_prompt, messages, instruction, output_schema, citations,
  target_context_id, decision_id, decided_at, request_id
)
VALUES (
  {{item_id:uuid}}, {{context_id:uuid}}, {{session_id:uuid}}, {{turn_seq:integer}}, {{model}},
  {{system_prompt}}, {{messages}}, {{instruction}}, {{output_schema}}, {{citations}},
  {{target_context_id:uuid}}, {{decision_id:uuid}}, {{decided_at:timestamp with time zone}}, {{request_id}}
)
