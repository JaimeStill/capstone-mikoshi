--| tier: native
--| native: pg_trgm — LIKE over the trigram index, and postgres — LIKE ALL over an array. Port: the engine's own index of parts of words, and one LIKE for each pattern.
--| key: session_id, seq
--| field: said_at timestamp with time zone not null
--| field: session_id uuid not null
--| field: seq integer not null
-- The turns in which each of the words was said, by a person or by the
-- agent, of every chat, or of those of a context and of every context
-- beneath it: context_id null is all. Each word is a LIKE pattern: first,
-- second, and third the longest three, '%' where there are fewer, and
-- rest the others.
--
-- The words' form is what the plan rests on. The trigram index serves a
-- LIKE and not a LIKE ALL, so the longest stand alone, and the rarest of
-- them leads. rest is lowered as one text so that the planner sees its
-- patterns before it runs: with a subquery it takes any words for rare and
-- sorts every turn that holds a common one, where ix_chat_said_recent,
-- walked back from the latest, has a page within some rows. The subtree's
-- walk stands inside its own condition for the same reason.
SELECT t.said_at, t.session_id, t.seq, s.context_id, s.name
FROM chat_said t JOIN chat_session s ON s.id = t.session_id
WHERE t.said LIKE LOWER({{first:text}})
  AND t.said LIKE LOWER({{second:text}})
  AND t.said LIKE LOWER({{third:text}})
  AND t.said LIKE ALL (CAST(LOWER(CAST({{rest:text ARRAY}} AS text)) AS text ARRAY))
  AND ({{context_id:uuid}} IS NULL OR s.context_id IN (
    WITH RECURSIVE down (id) AS (
        SELECT c.id FROM context c WHERE c.id = {{context_id:uuid}}
      UNION
        SELECT c.id FROM context c JOIN down d ON c.parent_id = d.id
    )
    SELECT d.id FROM down d
  ))
