ALTER TABLE chat_session
  DROP CONSTRAINT IF EXISTS cc_chat_session_hold,
  DROP COLUMN IF EXISTS result,
  DROP COLUMN IF EXISTS instruction;
