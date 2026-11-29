ALTER TABLE chat_session
  DROP COLUMN IF EXISTS parent_call_id,
  DROP COLUMN IF EXISTS parent_turn_seq,
  DROP COLUMN IF EXISTS parent_session_id;
