--| tier: standard
--| returning: find
-- Inserts one session under its context, its id minted by the service and
-- its creation and last activity times the columns' defaults. An unknown
-- context is a foreign key violation.
INSERT INTO chat_session (id, context_id) VALUES ({{id:uuid}}, {{context_id:uuid}})
