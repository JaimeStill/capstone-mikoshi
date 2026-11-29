--| tier: native
--| native: postgres — jsonb containment: a turn's items, a jsonb array, @> a one-object array built by jsonb_build_array and jsonb_build_object, finds the turn holding a call's function call or its output by type and call id. Port: an engine's JSON path test over the stored array (SQL Server: OPENJSON with a WHERE on its columns; MySQL: JSON_CONTAINS).
-- The calls pending a person's decision that one session's answer waits
-- on, each with the session holding it, that session's context, and, for
-- a child's call, the parent's call the child runs for: the session's
-- own, in the order the model made them, then those of each child
-- session, a bound analysis's sub-agent, that still waits, in the order
-- the children were created and, within one, the order its model made
-- them. A child waits while its parent's turns hold the call it runs for
-- and no output of that call, so a child whose call has its output, or
-- whose call's turn never committed, holds the parent back no more. The
-- session read lists them, a response to them and an interrupting
-- message read them, and a stop announces them.
-- ix_chat_interaction_session serves each session's order.
SELECT i.id, i.call_id, i.tool AS name, i.arguments, i.session_id, s.context_id, s.parent_call_id
FROM chat_interaction i
JOIN chat_session s ON s.id = i.session_id
WHERE i.decision IS NULL
  AND (
    s.id = {{session_id:uuid}}
    OR (
      s.parent_session_id = {{session_id:uuid}}
      AND EXISTS (
        SELECT 1 FROM chat_turn t WHERE t.session_id = s.parent_session_id
          AND t.items @> jsonb_build_array(jsonb_build_object('type', 'function_call', 'call_id', s.parent_call_id))
      )
      AND NOT EXISTS (
        SELECT 1 FROM chat_turn t WHERE t.session_id = s.parent_session_id
          AND t.items @> jsonb_build_array(jsonb_build_object('type', 'function_call_output', 'call_id', s.parent_call_id))
      )
    )
  )
ORDER BY s.parent_session_id IS NOT NULL, s.created_at, s.id, i.turn_seq, i.position
