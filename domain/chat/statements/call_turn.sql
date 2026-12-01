--| tier: native
--| native: postgres — jsonb containment: a turn's items, a jsonb array, @> a one-object array built by jsonb_build_array and jsonb_build_object, finds the turn holding a call's function call or its output by type and call id. Port: an engine's JSON path test over the stored array (SQL Server: OPENJSON with a WHERE on its columns; MySQL: JSON_CONTAINS).
-- The seq of the session's turn that holds one call: for a bound
-- analysis, the key of the call's child session; for save_analysis, the
-- turn its origin names. It is the session's latest turn holding a call
-- of that id while no output answers it, the turn a call a person
-- decided, or a suspended call, was stopped in; or, when no turn holds
-- the call unanswered, one past the session's last turn, the turn the
-- running model call's call commits in. So a call id the model reuses
-- after an answered call of the same id names a turn of its own.
SELECT COALESCE(
  (
    SELECT MAX(t.seq) FROM chat_turn t WHERE t.session_id = {{session_id:uuid}}
      AND t.items @> jsonb_build_array(jsonb_build_object('type', 'function_call', 'call_id', {{call_id:text}}))
      AND NOT EXISTS (
        SELECT 1 FROM chat_turn o WHERE o.session_id = {{session_id:uuid}} AND o.seq >= t.seq
          AND o.items @> jsonb_build_array(jsonb_build_object('type', 'function_call_output', 'call_id', {{call_id:text}}))
      )
  ),
  (SELECT COALESCE(MAX(t.seq), 0) + 1 FROM chat_turn t WHERE t.session_id = {{session_id:uuid}})
) AS seq
