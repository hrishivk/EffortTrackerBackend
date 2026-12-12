-- Migration: the credentials vault
--
-- Two new tables. sync() would create them on startup too; this file is for
-- databases set up by hand and to record the shape.
--
-- credentials: each person's own saved logins. username_enc, secret_enc and
-- notes_enc are AES-256-GCM ciphertext written by the app with
-- CREDENTIALS_ENC_KEY - nothing here can read them.
--
-- credential_verifications: one row per login session, holding the sha256 of
-- the emailed code and how long confidential credentials stay unlocked.
--
-- Re-running is safe: IF NOT EXISTS.

BEGIN;

CREATE TABLE IF NOT EXISTS tracker.credentials (
  id              VARCHAR(20)  PRIMARY KEY,
  owner_id        VARCHAR(20)  NOT NULL REFERENCES tracker.users(id) ON DELETE CASCADE,
  project_id      VARCHAR(20)  REFERENCES tracker.projects(id) ON DELETE SET NULL,
  title           VARCHAR(150) NOT NULL,
  url             VARCHAR(500),
  username_enc    TEXT,
  secret_enc      TEXT         NOT NULL,
  notes_enc       TEXT,
  is_confidential BOOLEAN      NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ  DEFAULT NOW(),
  updated_at      TIMESTAMPTZ  DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS credentials_owner_id ON tracker.credentials (owner_id);

CREATE TABLE IF NOT EXISTS tracker.credential_verifications (
  id              VARCHAR(20) PRIMARY KEY,
  session_id      VARCHAR(64) NOT NULL,
  user_id         VARCHAR(20) NOT NULL REFERENCES tracker.users(id) ON DELETE CASCADE,
  code_hash       VARCHAR(64),
  code_expires_at TIMESTAMPTZ,
  attempts        INTEGER     NOT NULL DEFAULT 0,
  unlocked_until  TIMESTAMPTZ,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS credential_verifications_session_id_user_id
  ON tracker.credential_verifications (session_id, user_id);

COMMIT;
