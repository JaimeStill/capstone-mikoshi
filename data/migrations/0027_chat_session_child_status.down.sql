ALTER TABLE chat_session
  DROP CONSTRAINT IF EXISTS cc_chat_session_name,
  DROP CONSTRAINT IF EXISTS cc_chat_session_child,
  DROP CONSTRAINT IF EXISTS cc_chat_session_status,
  DROP CONSTRAINT IF EXISTS fk_chat_session_item,
  DROP COLUMN IF EXISTS ended_at,
  DROP COLUMN IF EXISTS started_at,
  DROP COLUMN IF EXISTS item_id,
  DROP COLUMN IF EXISTS name,
  DROP COLUMN IF EXISTS status;
