--| tier: standard
-- Appends one turn to a session, numbered one past the session's last
-- turn, or 1 for its first, with its served model, in the transaction
-- that touched the session.
INSERT INTO chat_turn (session_id, seq, items, model)
VALUES (
  {{session_id:uuid}},
  (SELECT COALESCE(MAX(t.seq), 0) + 1 FROM chat_turn t WHERE t.session_id = {{session_id:uuid}}),
  {{items}},
  {{model}}
)
