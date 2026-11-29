ALTER TABLE analysis
  DROP CONSTRAINT IF EXISTS cc_analysis_approval,
  DROP CONSTRAINT IF EXISTS cc_analysis_origin,
  ADD CONSTRAINT cc_analysis_origin CHECK (
    (turn_seq IS NOT NULL AND messages IS NOT NULL AND system_prompt IS NOT NULL AND instruction IS NULL AND output_schema IS NULL)
    OR (turn_seq IS NULL AND messages IS NULL AND system_prompt IS NULL AND instruction IS NOT NULL AND output_schema IS NOT NULL)
  ),
  DROP COLUMN IF EXISTS approver,
  DROP COLUMN IF EXISTS request_id,
  DROP COLUMN IF EXISTS decided_at,
  DROP COLUMN IF EXISTS decision_id,
  DROP COLUMN IF EXISTS target_context_id;
