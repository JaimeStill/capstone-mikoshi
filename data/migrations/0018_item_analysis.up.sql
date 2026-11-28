-- Widens the item types to include analysis: an item a caller creates
-- from content it derived, whose origin the analysis table keeps.
ALTER TABLE item DROP CONSTRAINT cc_item_type;
ALTER TABLE item ADD CONSTRAINT cc_item_type CHECK (type IN ('file', 'record', 'analysis'));
