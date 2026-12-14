-- Migration: room group chat
--
-- One new table; sync() would also create it on startup. Who may read and
-- post is the room's own access rule, so there is no membership column.
--
-- SET NULL: a reply outlives the message it answered.
--
-- Re-running is safe: IF NOT EXISTS.

BEGIN;

CREATE TABLE IF NOT EXISTS tracker.room_messages (
  id          VARCHAR(20) PRIMARY KEY,
  room_id     VARCHAR(20) NOT NULL REFERENCES tracker.rooms(id) ON DELETE CASCADE,
  sender_id   VARCHAR(20) NOT NULL REFERENCES tracker.users(id) ON DELETE CASCADE,
  body        TEXT        NOT NULL,
  reply_to_id VARCHAR(20) REFERENCES tracker.room_messages(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- A room's history, newest first.
CREATE INDEX IF NOT EXISTS room_messages_room_id_created_at
  ON tracker.room_messages (room_id, created_at);

COMMIT;
