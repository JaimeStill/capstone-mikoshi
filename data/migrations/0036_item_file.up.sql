-- A file item's identity: its content and its name. The unique partial
-- index over the file items holds at most one file item per SHA-256 and
-- name, so the completion of an upload whose content and name match an
-- existing file item answers with that item and creates none (a partial
-- index is a native form of PostgreSQL; another engine holds the rule with
-- a filtered unique index). Records and analyses are left out: each create
-- makes an item.
CREATE UNIQUE INDEX uq_item_file ON item (sha256, name) WHERE type = 'file';
