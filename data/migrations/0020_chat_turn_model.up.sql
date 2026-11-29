-- Adds each turn's served model: the model its model call's event names,
-- stored with the turn so a saved answer keeps the model that served it.
-- A turn appended before this column has none.
ALTER TABLE chat_turn ADD COLUMN model text;
