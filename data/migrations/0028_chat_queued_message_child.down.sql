ALTER TABLE chat_queued_message
  DROP CONSTRAINT IF EXISTS cc_chat_queued_message_child,
  DROP CONSTRAINT IF EXISTS fk_chat_queued_message_child,
  DROP COLUMN IF EXISTS child_session_id;
