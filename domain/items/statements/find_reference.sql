--| tier: standard
-- The id of the item placed in one context by reference, when it is.
SELECT item_id FROM context_item WHERE context_id = {{context_id:uuid}} AND item_id = {{item_id:uuid}}
