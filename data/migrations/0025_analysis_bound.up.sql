-- Widens the analyses' origin to a third shape, a bound analysis: the
-- answer of a sub-agent a chat session ran over another context on a
-- person's approval. It keeps the context and the session that asked for
-- it, the target context it ran over, the model, its instruction, the
-- system prompt, and its citations, with no turn, messages, or schema; and
-- the approval's facts, the id of the response that approved it, the time
-- it was decided, and the request's id, all NULL when a stored rule
-- allowed it without asking. The approver is NULL until requests carry an
-- identity. The target is a plain value with no foreign key, as the
-- context is. A saved answer and an extraction keep no target or
-- approval.
ALTER TABLE analysis
  ADD COLUMN target_context_id uuid,
  ADD COLUMN decision_id uuid,
  ADD COLUMN decided_at timestamptz,
  ADD COLUMN request_id text,
  ADD COLUMN approver text,
  DROP CONSTRAINT cc_analysis_origin,
  ADD CONSTRAINT cc_analysis_origin CHECK (
    (turn_seq IS NOT NULL AND messages IS NOT NULL AND system_prompt IS NOT NULL AND instruction IS NULL AND output_schema IS NULL AND target_context_id IS NULL)
    OR (turn_seq IS NULL AND messages IS NULL AND system_prompt IS NULL AND instruction IS NOT NULL AND output_schema IS NOT NULL AND target_context_id IS NULL)
    OR (turn_seq IS NULL AND messages IS NULL AND system_prompt IS NOT NULL AND instruction IS NOT NULL AND output_schema IS NULL AND target_context_id IS NOT NULL)
  ),
  ADD CONSTRAINT cc_analysis_approval CHECK (
    (decision_id IS NULL) = (decided_at IS NULL)
    AND (decision_id IS NULL OR target_context_id IS NOT NULL)
    AND (request_id IS NULL OR decision_id IS NOT NULL)
    AND (approver IS NULL OR decision_id IS NOT NULL)
  );
