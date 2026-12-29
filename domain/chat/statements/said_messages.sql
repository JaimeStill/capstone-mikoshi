--| tier: native
--| native: postgres — jsonb_path_query_array, which leaves a turn's messages of its items, and UNNEST over two arrays at once. Port: the engine's own JSON functions, or whole turns, whose other items the service passes over.
-- The messages of the turns that session_ids and seqs name, side by side,
-- from which a passage is cut: of each turn its messages in their order,
-- without what its tools returned, which can be long, and the ids of its
-- session's children, by which a sub-agent's result is known from a
-- person's message.
SELECT t.session_id, t.seq,
  JSONB_PATH_QUERY_ARRAY(t.items, '$[*] ? (@.type == "message")') AS items,
  (SELECT COALESCE(JSONB_AGG(k.id), '[]') FROM chat_session k WHERE k.parent_session_id = t.session_id) AS children
FROM UNNEST({{session_ids:uuid ARRAY}}, {{seqs:integer ARRAY}}) AS n (session_id, seq)
JOIN chat_turn t ON t.session_id = n.session_id AND t.seq = n.seq
