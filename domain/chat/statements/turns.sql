--| tier: standard
-- The turns of one session, oldest first, as the read returns each.
SELECT seq, items, created_at FROM chat_turn WHERE session_id = {{session_id:uuid}} ORDER BY seq
