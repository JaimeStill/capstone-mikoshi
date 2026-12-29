--| tier: native
--| native: postgres — an INSERT in a WITH clause whose RETURNING the statement's own INSERT reads, and UNNEST over several arrays at once. Port: two statements in the one transaction, the second reading the session's last turn.
-- Appends one turn to a session, numbered one past the session's last
-- turn, or 1 for its first, with its served model, in the transaction
-- that touched the session, and with it what was said in the turn, for
-- the search of the chats, so that no turn is stored without its words:
-- texts, what each message of a person's or the agent's says, in small
-- letters. A user message that names a sub-agent, children its id, is the
-- service's if the session has that child: instead holds the person's
-- words in it, none in a sub-agent's result. A turn in which nothing was
-- said, and a child session's, has no such row.
WITH turn AS (
  INSERT INTO chat_turn (session_id, seq, items, model)
  VALUES (
    {{session_id:uuid}},
    (SELECT COALESCE(MAX(t.seq), 0) + 1 FROM chat_turn t WHERE t.session_id = {{session_id:uuid}}),
    {{items}},
    {{model}}
  )
  RETURNING session_id, seq, created_at
)
INSERT INTO chat_said (session_id, seq, said_at, said)
SELECT o.session_id, o.seq, o.created_at, LOWER(o.said)
FROM (
  SELECT t.session_id, t.seq, t.created_at, (
    SELECT STRING_AGG(w.words, E'\n' ORDER BY w.at)
    FROM (
      SELECT n.at, CASE WHEN n.child <> '' AND EXISTS (
        SELECT 1 FROM chat_session k WHERE k.parent_session_id = t.session_id AND CAST(k.id AS text) = n.child
      ) THEN n.instead ELSE n.words END AS words
      FROM UNNEST({{texts:text ARRAY}}, {{children:text ARRAY}}, {{instead:text ARRAY}}) WITH ORDINALITY AS n (words, child, instead, at)
    ) w
    WHERE w.words <> ''
  ) AS said
  FROM turn t JOIN chat_session s ON s.id = t.session_id
  WHERE s.parent_session_id IS NULL
) o
WHERE o.said <> ''
