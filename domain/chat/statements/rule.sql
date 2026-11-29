--| tier: standard
-- One rule of one context, as the add returns it and the removal reads it
-- before it deletes it.
SELECT id, context_id, tool, argument, argument_values, effect, created_at FROM chat_rule
WHERE id = {{id:uuid}} AND context_id = {{context_id:uuid}}
