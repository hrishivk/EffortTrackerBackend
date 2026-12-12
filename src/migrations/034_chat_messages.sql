-- Migration: direct-message chat
--
-- One new table; sync() would also create it on startup. A conversation is
-- just the pair of people, so there is no conversation table.
--
-- Re-running is safe: IF NOT EXISTS.

BEGIN;

CREATE TABLE IF NOT EXISTS tracker.chat_messages (
  id           VARCHAR(20) PRIMARY KEY,
  sender_id    VARCHAR(20) NOT NULL REFERENCES tracker.users(id) ON DELETE CASCADE,
  recipient_id VARCHAR(20) NOT NULL REFERENCES tracker.users(id) ON DELETE CASCADE,
  body         TEXT        NOT NULL,
  read_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

-- A conversation's history, newest first.
CREATE INDEX IF NOT EXISTS chat_messages_sender_id_recipient_id_created_at
  ON tracker.chat_messages (sender_id, recipient_id, created_at);
-- Unread counts.
CREATE INDEX IF NOT EXISTS chat_messages_recipient_id_read_at
  ON tracker.chat_messages (recipient_id, read_at);

COMMIT;
