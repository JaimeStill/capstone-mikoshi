--| tier: standard
-- Removes one rule of one context, in the transaction that read it.
DELETE FROM chat_rule WHERE id = {{id:uuid}} AND context_id = {{context_id:uuid}}
