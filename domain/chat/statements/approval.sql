--| tier: standard
-- The approval of one call of one session, as a bound analysis's origin
-- names it: the id of the response that approved it, the time it was
-- decided, and the request's id. No row is a call no person approved.
SELECT decision_id, decided_at, request_id FROM chat_interaction
WHERE session_id = {{session_id:uuid}} AND call_id = {{call_id:text}} AND decision = 'approve'
