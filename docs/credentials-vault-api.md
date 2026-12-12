# Credentials vault API

Each person keeps their own logins (project or otherwise). **Only the owner
can see their credentials**: SP, AM and everyone else get "Credential not
found" for another person's id, and the list returns the caller's rows alone.

All routes are under `/role-user`, open to every signed-in role. Ids go in the
query string, like the rest of the API.

## Setup

`CREDENTIALS_ENC_KEY` - 64 hex characters (`openssl rand -hex 32`). The same
value on every server that shares a database. Losing it loses every saved
secret. Tables: migration 033.

## Credentials

| Method | Path | Body | Notes |
|---|---|---|---|
| GET | `/credentials` | | `{ credentials: [...], unlockedUntil }`. No secrets; a confidential row's `username` is `null`. |
| GET | `/credentials/reveal?id=` | | `{ username, secret, notes }`. Confidential: 403 until unlocked. |
| POST | `/credentials` | `title`*, `secret`*, `username`, `url`, `notes`, `project_id`, `is_confidential` | 201 `{ id }`. `project_id` must be a project the caller can see. |
| PATCH | `/credentials?id=` | any of the above | Fields left out keep their value. Confidential: 403 until unlocked. |
| DELETE | `/credentials?id=` | | Confidential: 403 until unlocked. |

A list row: `id, title, url, projectId, projectName, isConfidential, username, createdAt, updatedAt`.

## Unlocking confidential credentials

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/credentials/send-code` | | Emails a 6-digit code to the caller. `{ email, expiresInMinutes }`. 5 per 15 minutes (429 after). |
| POST | `/credentials/verify-code` | `{ code }` | `{ unlockedUntil }`. 400 on a wrong or expired code; 5 wrong tries spend the code. |
| POST | `/credentials/lock` | | Locks again now. |

- The code is valid for 10 minutes and once only; it is stored as a sha256,
  never in plain text.
- Unlocking lasts 10 minutes and covers **this login session only** (the
  JWT's `sid`), so another browser or device stays locked.
- 403 with "Verify with the code sent to your email first" is the cue to
  show the code prompt.
