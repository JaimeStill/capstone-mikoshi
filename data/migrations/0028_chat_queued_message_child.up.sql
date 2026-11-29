-- Adds each queued message's target: the child session of the message's
-- session whose sub-agent the message is sent to, NULL for a message to
-- the main agent. A targeted message queues on its session, under the
-- session's one lease: the sub-agent takes it at its next model call
-- while it runs, it waits for the sub-agent while the sub-agent is
-- paused, and the main agent takes it, with a note naming the sub-agent
-- and its status, once the sub-agent has finished, stopped, or failed. A
-- message is deleted with its target by cascade.
ALTER TABLE chat_queued_message
  ADD COLUMN child_session_id uuid,
  ADD CONSTRAINT fk_chat_queued_message_child FOREIGN KEY (child_session_id) REFERENCES chat_session (id) ON DELETE CASCADE,
  ADD CONSTRAINT cc_chat_queued_message_child CHECK (child_session_id <> session_id);
