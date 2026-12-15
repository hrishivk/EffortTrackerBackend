-- Migration: who has seen what in a room's chat
--
-- Three new tables; sync() would also create them on startup.
--   room_reads:         how far each person has read a room, moved forward
--                       while its chat is open ("seen by" faces).
--   room_message_views: when each person first saw each message ("Message
--                       info"). Never written for someone's own messages.
--   room_meetings:      a Google Meet shared in the chat (its message), when
--                       it was marked ended, and for a scheduled one when it
--                       starts, its name and when the room was reminded.
--
-- Re-running is safe: IF NOT EXISTS.

BEGIN;

CREATE TABLE IF NOT EXISTS tracker.room_reads (
  room_id      VARCHAR(20) NOT NULL REFERENCES tracker.rooms(id) ON DELETE CASCADE,
  user_id      VARCHAR(20) NOT NULL REFERENCES tracker.users(id) ON DELETE CASCADE,
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS tracker.room_message_views (
  message_id VARCHAR(20) NOT NULL REFERENCES tracker.room_messages(id) ON DELETE CASCADE,
  user_id    VARCHAR(20) NOT NULL REFERENCES tracker.users(id) ON DELETE CASCADE,
  seen_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (message_id, user_id)
);

CREATE TABLE IF NOT EXISTS tracker.room_meetings (
  message_id    VARCHAR(20) PRIMARY KEY REFERENCES tracker.room_messages(id) ON DELETE CASCADE,
  room_id       VARCHAR(20) NOT NULL REFERENCES tracker.rooms(id) ON DELETE CASCADE,
  ended_at      TIMESTAMPTZ,
  ended_by      VARCHAR(20) REFERENCES tracker.users(id) ON DELETE SET NULL,
  scheduled_for TIMESTAMPTZ,
  title         VARCHAR(120),
  reminded_at   TIMESTAMPTZ
);

-- room_meetings may already exist from before meetings could be scheduled
-- (created by sync() with only message_id..ended_by); CREATE TABLE above
-- skips it then, so add the scheduling columns separately.
ALTER TABLE tracker.room_meetings
  ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS title         VARCHAR(120),
  ADD COLUMN IF NOT EXISTS reminded_at   TIMESTAMPTZ;

-- The scheduler's lookup: meetings that are due.
CREATE INDEX IF NOT EXISTS room_meetings_scheduled_for
  ON tracker.room_meetings (scheduled_for);

COMMIT;
