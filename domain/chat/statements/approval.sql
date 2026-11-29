--| tier: native
--| native: postgres — jsonb containment: a turn's items, a jsonb array, @> a one-object array built by jsonb_build_array and jsonb_build_object, finds the turn holding a call's function call or its output by type and call id. Port: an engine's JSON path test over the stored array (SQL Server: OPENJSON with a WHERE on its columns; MySQL: JSON_CONTAINS).
-- The approval of one call of one session, as a bound analysis's origin
-- names it: the id of the response that approved it, the time it was
-- decided, and the request's id. Only the call in the session's latest
-- turn holding a call of that id, while no output answers it, counts, so
-- a call id the model reuses after an answered call of the same id never
-- finds the earlier call's approval. No row is a call no person approved.
SELECT i.decision_id, i.decided_at, i.request_id FROM chat_interaction i
WHERE i.session_id = {{session_id:uuid}} AND i.call_id = {{call_id:text}} AND i.decision = 'approve'
  AND i.turn_seq = (
    SELECT MAX(t.seq) FROM chat_turn t WHERE t.session_id = {{session_id:uuid}}
      AND t.items @> jsonb_build_array(jsonb_build_object('type', 'function_call', 'call_id', {{call_id:text}}))
  )
  AND NOT EXISTS (
    SELECT 1 FROM chat_turn t WHERE t.session_id = {{session_id:uuid}} AND t.seq >= i.turn_seq
      AND t.items @> jsonb_build_array(jsonb_build_object('type', 'function_call_output', 'call_id', {{call_id:text}}))
  )
