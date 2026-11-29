ALTER TABLE item DROP CONSTRAINT cc_item_type;
ALTER TABLE item ADD CONSTRAINT cc_item_type CHECK (type IN ('file', 'record'));
