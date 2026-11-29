ALTER TABLE analysis
  DROP CONSTRAINT IF EXISTS cc_analysis_subagent,
  DROP COLUMN IF EXISTS continues,
  DROP COLUMN IF EXISTS subagent_session_id;
