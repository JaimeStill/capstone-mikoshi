-- Names each session a person created that holds a message and has no
-- name: the beginning of its first message, as the message that opens a
-- session names it from here on, its runs of white space each one space,
-- cut to 80 characters with an ellipsis its last. The message is the
-- first a person sent in the session's first turn, or, with no turn, the
-- first queued. The name column held a child session's analysis name
-- alone before; a session with no message keeps none (jsonb's operators
-- and functions are native forms of PostgreSQL; another engine reads the
-- turns' arrays with its own JSON functions).
UPDATE chat_session s
SET name = CASE WHEN char_length(o.text) > 80 THEN rtrim(left(o.text, 79)) || '…' ELSE o.text END
FROM (
  SELECT c.id, btrim(regexp_replace(COALESCE(
    (
      SELECT (
        SELECT string_agg(p.part ->> 'text', '' ORDER BY p.at)
        FROM jsonb_array_elements(e.item -> 'content') WITH ORDINALITY AS p (part, at)
        WHERE p.part ->> 'type' = 'input_text'
      )
      FROM chat_turn t, jsonb_array_elements(t.items) WITH ORDINALITY AS e (item, at)
      WHERE t.session_id = c.id AND t.seq = 1
        AND e.item ->> 'type' = 'message' AND e.item ->> 'role' = 'user'
      ORDER BY e.at
      LIMIT 1
    ),
    (SELECT q.text FROM chat_queued_message q WHERE q.session_id = c.id AND q.child_session_id IS NULL ORDER BY q.seq LIMIT 1)
  ), '\s+', ' ', 'g')) AS text
  FROM chat_session c
  WHERE c.parent_session_id IS NULL AND c.name IS NULL
) o
WHERE o.id = s.id AND o.text <> '';
