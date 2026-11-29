-- Adds whether each queued message interrupts the running answer: an
-- interrupting message is taken ahead of the answer's next model call, and
-- answers a session's pending calls by denying them with its text as the
-- note; a plain one waits for the running answer to settle. A message
-- queued before this column is plain.
ALTER TABLE chat_queued_message ADD COLUMN interrupt boolean NOT NULL DEFAULT false;
