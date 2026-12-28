--| tier: standard
--| returning: find
-- Sets one session's name, within the context named with it, its last
-- activity unchanged, so a rename neither moves it in the read of every
-- context's sessions nor puts off its expiry. It changes no row when the
-- session has that name, or when the
-- session does not exist there, or is a child session, whose name is its
-- analysis's.
UPDATE chat_session SET name = {{name:text}}
WHERE id = {{id:uuid}} AND context_id = {{context_id:uuid}} AND parent_session_id IS NULL
  AND (name IS NULL OR name <> {{name:text}})
