-- What was said in each turn of the chats that a person started: one row
-- for a turn whose items hold a person's message or an answer's text,
-- both in one text, in small letters, as the search of the chats reads
-- it. What a tool returned, what the model reasoned, and a sub-agent's
-- result aren't in it, nor is any turn of a child session. chat_turn
-- keeps the turn as it is; the service writes this row in the statement
-- that appends the turn, and it goes with it by cascade, so nothing that
-- a person deleted is found. said_at is the turn's own time, held here so
-- that one index gives the latest first.
--
-- The index over the text holds its trigrams, so a part of a word is
-- found, and so are words of a script that puts no spaces between them; a
-- word of two characters has no trigram that serves, and the search reads
-- the rows for it (the index is a native form of the pg_trgm extension;
-- another engine expresses it with its own). fastupdate is off so that
-- each append pays for its own entries: with it, one append in some
-- hundreds waits for those of all the others.
--
-- The foreign key comes with the table, before the turns are read: from
-- there until this migration ends an append of any other instance waits,
-- so no turn falls between the read and the end, while reads of the
-- chats go on. An instance of an earlier version that still runs
-- afterwards appends turns without this row, and the search doesn't find
-- them.
CREATE TABLE chat_said (
  session_id uuid NOT NULL,
  seq integer NOT NULL,
  said_at timestamptz NOT NULL,
  said text NOT NULL,
  CONSTRAINT pk_chat_said PRIMARY KEY (session_id, seq),
  CONSTRAINT fk_chat_said_turn FOREIGN KEY (session_id, seq) REFERENCES chat_turn (session_id, seq) ON DELETE CASCADE,
  CONSTRAINT cc_chat_said_said CHECK (said <> '')
);

-- The turns appended before, as the service writes each from here on. A
-- sub-agent's result stands in a turn as a person's message, the JSON that
-- begins with the child session's id; a message that a person sent to a
-- sub-agent which had ended stands behind a note of the service's, and
-- only the person's words after it are taken. Both are known by the ids
-- of the session's own children, and by the form in which the service
-- writes them: a message that is of neither form, as one with a status
-- that no sub-agent has, is a person's, as the session's read shows it.
-- (jsonb's path queries and operators and the regular expression are
-- native forms of PostgreSQL; the lax path passes over an item without
-- content instead of failing.)
INSERT INTO chat_said (session_id, seq, said_at, said)
SELECT o.session_id, o.seq, o.created_at, LOWER(o.said)
FROM (
  SELECT t.session_id, t.seq, t.created_at, (
    SELECT STRING_AGG(COALESCE(note.words, m.words), E'\n' ORDER BY m.at)
    FROM (
      SELECT e.at, e.item ->> 'role' = 'user' AND JSONB_ARRAY_LENGTH(JSONB_PATH_QUERY_ARRAY(e.item, '$.content[*]')) = 1 AS may_be_sent, (
        SELECT STRING_AGG(p.part ->> 'text', '' ORDER BY p.at)
        FROM JSONB_PATH_QUERY(e.item, '$.content[*]') WITH ORDINALITY AS p (part, at)
        WHERE p.part ->> 'type' = CASE e.item ->> 'role' WHEN 'user' THEN 'input_text' WHEN 'assistant' THEN 'output_text' END
      ) AS words
      FROM JSONB_PATH_QUERY(t.items, '$[*]') WITH ORDINALITY AS e (item, at)
      WHERE e.item ->> 'type' = 'message'
    ) m
    LEFT JOIN LATERAL (
      SELECT SUBSTR(m.words, STRPOS(m.words, E':\n\n') + 3) AS words
      FROM chat_session k
      WHERE m.may_be_sent AND k.parent_session_id = t.session_id
        AND STARTS_WITH(m.words, '(service) This message was sent to sub-agent ' || k.id || ', which is ')
        AND m.words ~ '^[^,]*, which is (running|paused|finished|stopped|failed):\n\n'
    ) note ON true
    WHERE m.words <> '' AND NOT EXISTS (
      SELECT 1 FROM chat_session k
      WHERE m.may_be_sent AND k.parent_session_id = t.session_id
        AND STARTS_WITH(m.words, '{"subagent_id":"' || k.id || '",')
        AND m.words ~ REPLACE('^{"subagent_id":<text>,"target":<text>,"name":<text>,"status":"(running|paused|finished|stopped|failed)"(,"item_id":<text>)?(,"content":<text>)?(,"error":<text>)?}$', '<text>', '"([^"\\]|\\.)*"')
    )
  ) AS said
  FROM chat_turn t JOIN chat_session s ON s.id = t.session_id
  WHERE s.parent_session_id IS NULL
) o
WHERE o.said <> '';

CREATE INDEX ix_chat_said_recent ON chat_said (said_at, session_id, seq);

CREATE INDEX ix_chat_said_said ON chat_said USING gin (said gin_trgm_ops) WITH (fastupdate = off);
