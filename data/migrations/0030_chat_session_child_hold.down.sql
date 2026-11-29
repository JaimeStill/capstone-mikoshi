DROP TABLE IF EXISTS chat_child_result;

ALTER TABLE chat_session
  DROP CONSTRAINT IF EXISTS cc_chat_session_decided,
  DROP CONSTRAINT IF EXISTS cc_chat_session_hold,
  DROP COLUMN IF EXISTS decision_id,
  DROP COLUMN IF EXISTS instruction;
