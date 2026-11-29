--| tier: standard
-- The origin of one analysis by its item's id, as the read by id
-- presents it.
SELECT context_id, session_id, target_context_id, turn_seq, model, system_prompt, messages, instruction,
  output_schema, citations, decision_id, decided_at, request_id, subagent_session_id, continues
FROM analysis WHERE item_id = {{item_id:uuid}}
