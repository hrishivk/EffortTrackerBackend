# Room chat API

A group chat in each workspace room. Whoever may open the room may read and
post in its chat, and no one else: SP, the workspace's creator and assigned
managers, and the room's active members. In a private workspace, members also
need this login session to have unlocked it with the key. Anyone else gets
"Room not found", the same as the room page. Table: migration 036.

## REST (`/role-user`, every role)

| Method | Path | Notes |
|---|---|---|
| GET | `/room-messages?room=<roomId>[&before=<iso>]` | 30 messages, oldest first, plus `hasMore`. Pass the oldest `createdAt` as `before` for the page before it. 404 "Room not found" without access. |

A message: `{ id, roomId, from, fromName, body, replyTo: { id, from, fromName, body } | null, createdAt }`;
`replyTo.body` is the first 200 characters.

## Socket (the same connection as docs/chat-api.md)

| Emit | Payload | Ack / effect |
|---|---|---|
| `room:join` | `{ roomId }` | Checks access, then joins the room's channel. Ack `{ ok }` or `{ ok: false, error }`. Join before sending or listening. |
| `room:leave` | `{ roomId }` | Leaves the channel. |
| `room:send` | `{ roomId, body, replyTo?, clientId? }` | Ack `{ ok, message }`. Everyone in the channel gets `room:message`. Body 1-4000 characters; shares the direct-message limit of 20 per 10 s. |
| `room:delete` | `{ id }` | The sender, or the workspace's managers and SP, delete it. Everyone in the channel gets `room:deleted { id, roomId }`. Replies keep their text and lose the quote. |
| `room:typing` | `{ roomId, typing }` | Others in the channel get `room:typing { roomId, from, name, typing }`. |

| Listen | Payload |
|---|---|
| `room:message` | A message, plus the sender's `clientId`. |
| `room:deleted` | `{ id, roomId }` |
| `room:typing` | `{ roomId, from, name, typing }` |

Access is checked on join, send and delete. Someone removed from a room while
its chat is open stops being able to send at once; they stop receiving once
they leave or reload the page.
