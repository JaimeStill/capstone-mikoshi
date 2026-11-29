--| tier: standard
-- Stores one call an answer's model call made that the policy asked a
-- person to decide, its id minted by the service, in the transaction that
-- appended the call's turn, so its turn is the session's last.
INSERT INTO chat_interaction (id, session_id, turn_seq, position, call_id, tool, arguments)
VALUES (
  {{id:uuid}},
  {{session_id:uuid}},
  (SELECT MAX(t.seq) FROM chat_turn t WHERE t.session_id = {{session_id:uuid}}),
  {{position:integer}},
  {{call_id:text}},
  {{tool:text}},
  {{arguments:text}}
)
