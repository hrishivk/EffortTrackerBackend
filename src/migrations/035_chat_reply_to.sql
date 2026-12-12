-- Migration: replies in chat
--
-- Run BEFORE deploying the code that declares `reply_to_id` on ChatMessage.
-- Sequelize SELECTs every declared attribute, so that code on a database
-- without this column fails every chat read.
--
-- SET NULL: a reply outlives the message it answered.
--
-- Re-running is safe: IF NOT EXISTS.

BEGIN;

ALTER TABLE tracker.chat_messages
  ADD COLUMN IF NOT EXISTS reply_to_id VARCHAR(20)
    REFERENCES tracker.chat_messages(id) ON DELETE SET NULL;

COMMIT;
