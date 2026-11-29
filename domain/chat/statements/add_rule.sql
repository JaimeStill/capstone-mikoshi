--| tier: standard
--| returning: rule
-- Adds one rule to its context, its id minted by the service and its
-- creation time the column's default, NULL argument and values for a rule
-- on every call of its tool. An unknown context is a foreign key
-- violation.
INSERT INTO chat_rule (id, context_id, tool, argument, argument_values, effect)
VALUES ({{id:uuid}}, {{context_id:uuid}}, {{tool}}, {{argument}}, {{argument_values}}, {{effect}})
