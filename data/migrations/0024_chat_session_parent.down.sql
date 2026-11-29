ALTER TABLE chat_session
  DROP COLUMN IF EXISTS parent_call_id,
  DROP COLUMN IF EXISTS parent_session_id;
