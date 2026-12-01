--| tier: standard
-- The turns of one session up to and including the turn numbered seq,
-- oldest first, each with its items and its served model: what saving
-- the answer of that turn, or saving an analysis from it, reads.
SELECT seq, items, model FROM chat_turn
WHERE session_id = {{session_id:uuid}} AND seq <= {{seq:integer}}
ORDER BY seq
