--| tier: native
--| native: pg_trgm — LIKE over the trigram index, and postgres — LIKE ALL over an array. Port: the engine's own index of parts of words, and one LIKE for each pattern.
--| key: session_id, seq
--| field: said_at timestamp with time zone not null
--| field: session_id uuid not null
--| field: seq integer not null
-- The turns in which each of the words was said, by a person or by the
-- agent, of every chat, or of those of a context and of every context
-- beneath it: context_id null is all. patterns holds one LIKE pattern for
-- each word, and longest the longest of them, which alone the trigram
-- index serves; the others are tried on what it leaves.
--
-- ix_chat_said_recent gives the latest first, so a word said often is
-- found by going back from the latest, and ix_chat_said_said finds a rare
-- one. The subtree's walk stands inside its own condition: beside the
-- SELECT it would keep the page's order and size from both.
SELECT t.said_at, t.session_id, t.seq, s.context_id, s.name
FROM chat_said t JOIN chat_session s ON s.id = t.session_id
WHERE t.said LIKE LOWER({{longest:text}})
  AND t.said LIKE ALL (ARRAY(
    SELECT LOWER(n.pattern) FROM UNNEST({{patterns:text ARRAY}}) AS n (pattern)
  ))
  AND ({{context_id:uuid}} IS NULL OR s.context_id IN (
    WITH RECURSIVE down (id) AS (
        SELECT c.id FROM context c WHERE c.id = {{context_id:uuid}}
      UNION
        SELECT c.id FROM context c JOIN down d ON c.parent_id = d.id
    )
    SELECT d.id FROM down d
  ))
