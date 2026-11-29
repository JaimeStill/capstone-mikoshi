--| tier: standard
-- Runs one child session of a session again, as relay_to_subagent resumes
-- its sub-agent: running from now, with no end, following the relayed
-- message as its instruction, keeping the analysis item it last saved
-- until the run saves another. Only a child that finished,
-- stopped, or failed resumes, so a child that already runs changes no row.
UPDATE chat_session SET status = 'running', started_at = CURRENT_TIMESTAMP, ended_at = NULL, instruction = {{instruction:text}}
WHERE id = {{id:uuid}} AND parent_session_id = {{parent_session_id:uuid}}
  AND status IN ('finished', 'stopped', 'failed')
