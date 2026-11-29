--| tier: native
--| native: postgres — jsonb containment: a turn's items, a jsonb array, @> a one-object array built by jsonb_build_array and jsonb_build_object, finds the turn holding a call's function call or its output by type and call id. Port: an engine's JSON path test over the stored array (SQL Server: OPENJSON with a WHERE on its columns; MySQL: JSON_CONTAINS).
-- Takes the lease of one session, within the context named with it, for
-- the holder until lease from now, on the database's clock, when no lease
-- holds the session or its lease has expired, and no call pending a
-- person's decision holds the answer back: none of the session's own, and
-- none of a child session that still waits, as the pending read counts
-- them, so a message never starts an answer the model cannot be called
-- for. It changes no row when the session does not exist there, a live
-- lease holds it, or a call is pending; the row's lock makes two takes of
-- one session take it once.
UPDATE chat_session
SET lease_holder = {{holder:text}}, lease_expires_at = CURRENT_TIMESTAMP + {{lease:interval}}
WHERE id = {{id:uuid}} AND context_id = {{context_id:uuid}}
  AND (lease_expires_at IS NULL OR lease_expires_at <= CURRENT_TIMESTAMP)
  AND NOT EXISTS (
    SELECT 1 FROM chat_interaction i
    JOIN chat_session s ON s.id = i.session_id
    WHERE i.decision IS NULL
      AND (
        s.id = {{id:uuid}}
        OR (
          s.parent_session_id = {{id:uuid}}
          AND EXISTS (
            SELECT 1 FROM chat_turn t WHERE t.session_id = s.parent_session_id AND t.seq = s.parent_turn_seq
              AND t.items @> jsonb_build_array(jsonb_build_object('type', 'function_call', 'call_id', s.parent_call_id))
          )
          AND NOT EXISTS (
            SELECT 1 FROM chat_turn t WHERE t.session_id = s.parent_session_id AND t.seq >= s.parent_turn_seq
              AND t.items @> jsonb_build_array(jsonb_build_object('type', 'function_call_output', 'call_id', s.parent_call_id))
          )
        )
      )
  )
