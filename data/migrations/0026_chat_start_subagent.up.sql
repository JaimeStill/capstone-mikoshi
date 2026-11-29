-- Renames the chat's bound_analysis tool to start_subagent wherever stored
-- chat state names it: the tool of each rule, the tool of each
-- interaction, pending or decided, and the name of each function call
-- among each turn's items. A rule's argument, target, keeps its name, and
-- the analysis a call saves stays a bound analysis. The turns' rewrite
-- reads and rebuilds each turn's jsonb array in order (jsonb containment,
-- jsonb_array_elements, and jsonb_set are native forms of PostgreSQL;
-- another engine rewrites the array with its own JSON functions).
UPDATE chat_rule SET tool = 'start_subagent' WHERE tool = 'bound_analysis';

UPDATE chat_interaction SET tool = 'start_subagent' WHERE tool = 'bound_analysis';

UPDATE chat_turn
SET items = (
  SELECT jsonb_agg(
    CASE WHEN e.item @> '{"type": "function_call", "name": "bound_analysis"}'
      THEN jsonb_set(e.item, '{name}', '"start_subagent"')
      ELSE e.item
    END
    ORDER BY e.ord
  )
  FROM jsonb_array_elements(chat_turn.items) WITH ORDINALITY AS e (item, ord)
)
WHERE items @> '[{"type": "function_call", "name": "bound_analysis"}]';
