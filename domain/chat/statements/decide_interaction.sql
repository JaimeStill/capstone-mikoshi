--| tier: standard
-- Records a person's decision on one pending call of one session: approve
-- or deny, the note, the id of the response that decided it, the time the
-- response was taken, the id of the request that carried it, and the
-- allow rule an always approval wrote, in the transaction that commits the
-- decided calls' outputs. It changes no row when the call is no longer
-- pending.
UPDATE chat_interaction
SET decision = {{decision:text}}, note = {{note}}, decision_id = {{decision_id:uuid}},
    decided_at = {{decided_at:timestamp with time zone}}, request_id = {{request_id}}, rule_id = {{rule_id}}
WHERE id = {{id:uuid}} AND session_id = {{session_id:uuid}} AND decision IS NULL
