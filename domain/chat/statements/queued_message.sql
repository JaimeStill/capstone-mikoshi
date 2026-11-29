--| tier: standard
-- One queued message by its id, as the message route's 202 returns it.
SELECT id, text, interrupt, queued_at FROM chat_queued_message WHERE id = {{id:uuid}}
