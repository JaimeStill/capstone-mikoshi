UPDATE chat_rule SET tool = 'bound_analysis' WHERE tool = 'start_subagent';

UPDATE chat_interaction SET tool = 'bound_analysis' WHERE tool = 'start_subagent';

UPDATE chat_turn
SET items = (
  SELECT jsonb_agg(
    CASE WHEN e.item @> '{"type": "function_call", "name": "start_subagent"}'
      THEN jsonb_set(e.item, '{name}', '"bound_analysis"')
      ELSE e.item
    END
    ORDER BY e.ord
  )
  FROM jsonb_array_elements(chat_turn.items) WITH ORDINALITY AS e (item, ord)
)
WHERE items @> '[{"type": "function_call", "name": "start_subagent"}]';
