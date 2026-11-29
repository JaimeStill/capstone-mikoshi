--| tier: standard
-- The calls of one session pending a person's decision, in the order the
-- model made them, as the session read and the interaction_required event
-- present each: what a response to them reads and the session read lists.
-- ix_chat_interaction_session serves the order.
SELECT id, call_id, tool AS name, arguments FROM chat_interaction
WHERE session_id = {{session_id:uuid}} AND decision IS NULL
ORDER BY turn_seq, position
