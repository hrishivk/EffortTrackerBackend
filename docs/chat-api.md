# Chat API

One-to-one direct messages between anyone in the company who isn't blocked.
A person only ever reads their own conversations. Table: migration 034.

## REST (`/role-user`, every role)

| Method | Path | Notes |
|---|---|---|
| GET | `/chat/contacts[?search=&page=&limit=&id=]` | Everyone you can message, 25 a page (`limit` up to 100): `{ contacts: [{ id, name, role, isShared, unread, last: { body, at, fromMe } \| null }], hasMore, page }`, newest conversation first, then by name. `search` matches the name; `id` returns just that person. |
| GET | `/chat/messages?with=<userId>[&before=<iso>]` | 20 messages, oldest first, plus `hasMore`. Pass the oldest `createdAt` as `before` for the page before it. |
| GET | `/chat/unread-count` | `{ count }` across all conversations. |

A message: `{ id, from, to, body, replyTo: { id, from, body } | null, createdAt, readAt }`; `replyTo.body` is the first 200 characters.

## Socket (socket.io, same host as the API)

Connect with `withCredentials: true`; the socket signs in with the same
httpOnly cookies as the API (the access token, or the refresh token once the
access one has lapsed). No cookie: `connect_error` "unauthorized".

| Emit | Payload | Ack / effect |
|---|---|---|
| `chat:send` | `{ to, body, replyTo?, clientId? }` | Ack `{ ok, message }` or `{ ok: false, error }`. Both people's sockets get `chat:message`. Body 1–4000 characters; 20 per 10 s. |
| `chat:delete` | `{ id }` | Deletes one of your own messages for both people. Both people's sockets get `chat:deleted`. Replies to it keep their text and lose the quote. Shares the send limit. |
| `chat:typing` | `{ to, typing }` | The other person gets `chat:typing { from, typing }`. |
| `chat:read` | `{ with }` | Marks what `with` sent you as read. They get `chat:read { by, readAt }`; your other tabs get `chat:read-self { with }`. |
| `presence:list` | | Ack `{ ok, online: userId[], people: [{ id, name }] }`. |

| Listen | Payload |
|---|---|
| `chat:message` | A message, plus `fromName` and the sender's `clientId`. Arrives in every tab of both people. |
| `chat:deleted` | `{ id, from, to, wasUnread, last: { body, at, from } \| null }`: the conversation's new last message, and whether the recipient still had the deleted one unread. |
| `presence` | `{ userId, name, online }` when someone's first tab connects or last tab leaves. |

Presence and the send limit live in memory: right for one node process. Behind
several processes, add socket.io's Redis adapter.
