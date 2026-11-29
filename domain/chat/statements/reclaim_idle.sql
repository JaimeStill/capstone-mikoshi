--| tier: standard
-- Deletes at most budget sessions idle for more than age, on the
-- database's clock, that are not saved and that no live lease holds, the
-- longest idle first, and by cascade their turns and their child
-- sessions: the sessions' reclaimer's pass. A child session is never
-- reclaimed of its own; it goes with its parent. The subquery reads
-- ix_chat_session_active_at in activity order and stops at the budget;
-- the outer conditions repeat its own, so a session an answer touched or
-- leased, or a person saved, after the subquery read it is checked again
-- under its row lock and kept.
DELETE FROM chat_session
WHERE id IN (
    SELECT s.id FROM chat_session s
    WHERE NOT s.saved
      AND s.parent_session_id IS NULL
      AND s.active_at < CURRENT_TIMESTAMP - {{age:interval}}
      AND (s.lease_expires_at IS NULL OR s.lease_expires_at <= CURRENT_TIMESTAMP)
    ORDER BY s.active_at
    FETCH FIRST {{budget:bigint}} ROWS ONLY
  )
  AND NOT saved
  AND parent_session_id IS NULL
  AND active_at < CURRENT_TIMESTAMP - {{age:interval}}
  AND (lease_expires_at IS NULL OR lease_expires_at <= CURRENT_TIMESTAMP)
