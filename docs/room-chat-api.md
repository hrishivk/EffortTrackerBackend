# Room chat API

A group chat in each workspace room. Whoever may open the room may read and
post in its chat, and no one else: SP, the workspace's creator and assigned
managers, and the room's active members. In a private workspace, members also
need this login session to have unlocked it with the key. Anyone else gets
"Room not found", the same as the room page. Tables: migrations 036 (messages) and 037 (reads, seen times and meetings).

## REST (`/role-user`, every role)

| Method | Path | Notes |
|---|---|---|
| GET | `/room-messages?room=<roomId>[&before=<iso>]` | 30 messages, oldest first, plus `hasMore` and the room's `workspaceId`; the newest page (no `before`) also has `reads: [{ userId, name, readAt }]`. Pass the oldest `createdAt` as `before` for the page before it. 404 "Room not found" without access. |
| GET | `/room-message-info?id=<messageId>` | "Message info": `{ id, sentAt, seen: [{ userId, name, seenAt }], notSeen: [{ userId, name }] }`. `seen` is newest first; `seenAt` is null for reads from before seen times were kept. `notSeen` is the room's active members who haven't. Never lists the sender. 404 "Message not found" without access. |

A message: `{ id, roomId, from, fromName, body, replyTo: { id, from, fromName, body } | null, createdAt, meeting? }`;
`meeting` is only on a shared Google Meet: `{ endedAt, endedBy, endedByName, scheduledFor, title }`; the
first three are null while it's on, `scheduledFor` is null for one started there and then.
`replyTo.body` is the first 200 characters.

## Socket (the same connection as docs/chat-api.md)

| Emit | Payload | Ack / effect |
|---|---|---|
| `room:join` | `{ roomId }` | Checks access, then joins the room's channel. Ack `{ ok }` or `{ ok: false, error }`. Join before sending or listening. |
| `room:leave` | `{ roomId }` | Leaves the channel. |
| `room:send` | `{ roomId, body, replyTo?, clientId?, mentions? }` | Ack `{ ok, message }`. Everyone in the channel gets `room:message`. Body 1-4000 characters; shares the direct-message limit of 20 per 10 s. `mentions` is the user ids the body @-mentions (see below). |
| `room:meet` | `{ roomId, link, clientId?, schedule?: { at?, title? } }` | Shares a Google Meet: `link` must be `meet.google.com/abc-defg-hij` (https optional, a query is dropped), else "That isn't a Google Meet link". Posted as a message whose body is the clean link; ack and `room:message` as for `room:send`. Everyone else in the room gets `room:meeting` on every tab and a bell notification. With `schedule.at` (an ISO time, up to a year ahead) it's for later: "Pick a time in the future" otherwise. `title` is up to 120 characters. |
| `room:meet-end` | `{ id }` | Ends a shared meeting (`id` is its message): its host or the workspace's managers and SP. Ack `{ ok, id, roomId, meeting }`. Everyone in the channel gets `room:meeting-ended`. Ending it again changes nothing. |
| `room:delete` | `{ id }` | The sender, or the workspace's managers and SP, delete it. Everyone in the channel gets `room:deleted { id, roomId }`. Replies keep their text and lose the quote. |
| `room:typing` | `{ roomId, typing }` | Others in the channel get `room:typing { roomId, from, name, typing }`. |
| `room:read` | `{ roomId }` | I've seen everything up to now. Ack `{ ok }`. Everyone in the channel gets `room:read`. Send while the chat is open and in front. |

| Listen | Payload |
|---|---|
| `room:message` | A message, plus the sender's `clientId`. |
| `room:deleted` | `{ id, roomId }` |
| `room:typing` | `{ roomId, from, name, typing }` |
| `room:read` | `{ roomId, userId, name, readAt }` |
| `room:notify` | A notice (below), to the room's other members on tabs that aren't in this room's chat. |
| `room:mention` | A notice, to an @-mentioned member on every tab, instead of `room:notify`. |
| `room:meeting` | A notice whose `body` is the Meet link, plus `{ phase, scheduledFor, title }`: `started` and `scheduled` go to every other member, `starting` (a scheduled one's time has come) to the whole room, host included. Every tab. |
| `room:meeting-ended` | `{ id, roomId, meeting: { endedAt, endedBy, endedByName } }` |

Access is checked on join, send and delete. Someone removed from a room while
its chat is open stops being able to send at once; they stop receiving once
they leave or reload the page.

## Notices

A notice: `{ roomId, roomName, workspaceId, workspaceName, messageId, from, fromName, body }`,
`body` being the first 140 characters. Every new message sends one to each of
the room's active members except the sender, through their own channel, so it
reaches them anywhere in the app. Plain notices skip tabs already in the room's
chat (they get `room:message`) and are live only, with no bell notification.

## Mentions

The client sends the ids it @-mentioned in `mentions`; the body keeps the
readable `@Full Name`. Only the room's active members count, never the sender,
at most 50 per message; any other id is dropped silently. `@all` on its own in
the body mentions every active member of the room (still never the sender). Each mentioned person
gets a notification (type `room_chat_mention`, `reference_id` the room id) and
`room:mention` on every open tab. A failed notification never fails the send.

## Seen by and message info

`room_reads` keeps one `readAt` per person per room; it only moves forward.
The client shows each reader's face under the last message created at or
before their `readAt`, leaving out their own messages and the viewer.

`room_message_views` keeps when each person first saw each message: every
`room:read` records the messages created since their previous read (not their
own; at most 200, and only the newest 200 on a first read).

## Google Meet

There is no Google integration: the person creates the meeting at
meet.google.com/new and pastes its link. The server accepts only Meet links
and stores the link alone as the message body, which clients show as a "Join
meeting" card. `room_meetings` keeps each shared meeting and when it was ended;
with no Google integration, "ended" is the host or a manager saying so (the
client also ends it when the host closes the meeting window it opened). Bell notifications have type `room_meeting`, `reference_id`
the room id.

A scheduled meeting is announced twice: when it's scheduled (bell type
`room_meeting_scheduled`) and when its time comes (`room_meeting_starting`). The
server checks every 30 s for due meetings, claims each one once (`reminded_at`)
so it's never announced twice, and skips ended ones.
