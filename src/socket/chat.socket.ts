import http from "http";
import jwt, { JwtPayload } from "jsonwebtoken";
import { Server, Socket } from "socket.io";
import { envConfig } from "../config/env.config";
import { ALLOWED_ORIGINS } from "../config/express.config";
import { User } from "../connection/models/user";
import { ChatService } from "../service/chat.service";
import { RoomChatService } from "../service/room-chat.service";
import { RateLimiter } from "../utils/rateLimiter";

// Live direct messages over socket.io (docs/chat-api.md).
//
// The socket signs in with the same httpOnly cookies as the REST API: the
// access token, or the refresh token when the access one has lapsed. Each
// person's sockets join the room `user:<id>`, so a message reaches every tab
// they have open.
//
// Presence is in memory, like the rate limiter: right for this single node
// process; behind several processes it would need socket.io's Redis adapter.

const chatService = new ChatService();
const roomChatService = new RoomChatService();
// Twenty messages per ten seconds per person: plenty to type, not to spam.
const sendLimiter = new RateLimiter(20, 10 * 1000);

// Who is connected, with how many tabs, and their name for "Active now".
const online = new Map<string, { tabs: number; name: string }>();
const room = (userId: string) => `user:${userId}`;
// Everyone with a room's chat open.
const roomChannel = (roomId: string) => `roomchat:${roomId}`;

// Who from the app is in each meeting's Google Meet call: meeting id → the
// sockets whose tab has its Meet window open. When the last one leaves (its
// window closed, or its tab gone) and nobody comes back within the grace,
// the meeting is marked ended for everyone. In memory: one server process.
const inCall = new Map<string, Set<string>>();
const emptyTimers = new Map<string, ReturnType<typeof setTimeout>>();
// Room for a reload or a quick rejoin before the card says ended.
const LEFT_CALL_GRACE_MS = 45_000;
// A tab that vanished (closed, crashed, lost its connection) may still have
// the call open in its Meet window, so it gets longer.
const GONE_GRACE_MS = 120_000;

type Ack = (response: { ok: boolean; error?: string; [key: string]: unknown }) => void;

// The messages a person may see. Anything else - a database or code error -
// is logged here and reaches the UI only as the generic fallback.
const USER_ERRORS = [
  /^Person not found$/,
  /^Message is empty$/,
  /^Messages can be at most \d+ characters$/,
  /^The message you replied to is gone$/,
  /^Message not found$/,
  /^Room not found$/,
  /^Your session is no longer valid\. Please sign in again$/,
  /^You're sending too fast/,
  /^That isn't a Google Meet link$/,
  /^Meeting not found$/,
  /^Only the host or a manager can end this meeting$/,
  /^Pick a valid date and time$/,
  /^Pick a time in the future$/,
  /^Meetings can be scheduled up to a year ahead$/,
];

const publicError = (error: any, fallback: string): string => {
  const message = String(error?.message ?? "");
  if (USER_ERRORS.some((re) => re.test(message))) return message;
  console.error(`[chat] ${fallback}:`, message);
  return fallback;
};

const readCookie = (header: string | undefined, name: string): string | undefined => {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
};

const userFromCookies = (header: string | undefined): { id: string; role: string; sid?: string } | null => {
  const tryVerify = (token: string | undefined, secret: string | undefined) => {
    if (!token || !secret) return null;
    try {
      const decoded = jwt.verify(token, secret) as JwtPayload;
      return decoded?.id
        ? { id: String(decoded.id), role: String(decoded.role), sid: decoded.sid ? String(decoded.sid) : undefined }
        : null;
    } catch {
      return null;
    }
  };
  return (
    tryVerify(readCookie(header, "rhythmrx_auth"), envConfig.ACCESS_SECRET) ??
    tryVerify(readCookie(header, "rhythmrx_refresh_auth"), envConfig.REFRESH_SECRET)
  );
};

// How often scheduled meetings are checked for having started.
const MEETING_CHECK_MS = 30_000;

const safeAck = (ack: unknown): Ack => (typeof ack === "function" ? (ack as Ack) : () => undefined);

export function initChatSocket(server: http.Server): Server {
  const io = new Server(server, {
    cors: { origin: ALLOWED_ORIGINS, credentials: true },
  });

  // Scheduled meetings: when one's time comes, its room is told it's starting.
  const meetingTimer = setInterval(async () => {
    try {
      for (const due of await roomChatService.startDueMeetings()) {
        io.to(due.to.map(room)).emit("room:meeting", due.notice);
      }
    } catch (error: any) {
      console.error("[chat] scheduled meetings:", error?.message ?? error);
    }
  }, MEETING_CHECK_MS);
  // Never keeps the process alive on its own.
  meetingTimer.unref();

  io.use(async (socket, next) => {
    const user = userFromCookies(socket.handshake.headers.cookie);
    if (!user) return next(new Error("unauthorized"));
    const row = await User.findOne({ where: { id: user.id, isBlocked: false }, attributes: ["id", "fullName"] }).catch(
      () => null
    );
    if (!row) return next(new Error("unauthorized"));
    socket.data.userId = user.id;
    // Room chat applies the room's access rule, which needs the role and the
    // login session (a private workspace is unlocked per session).
    socket.data.role = user.role;
    socket.data.sid = user.sid;
    // Sent with each message so the recipient's popup can say who it's from.
    socket.data.userName = row.fullName;
    next();
  });

  io.on("connection", (socket: Socket) => {
    const me: string = socket.data.userId;
    socket.join(room(me));

    const name = socket.data.userName as string;
    const tabs = (online.get(me)?.tabs ?? 0) + 1;
    online.set(me, { tabs, name });
    if (tabs === 1) socket.broadcast.emit("presence", { userId: me, name, online: true });

    socket.on("presence:list", (ack) =>
      safeAck(ack)({
        ok: true,
        online: [...online.keys()],
        people: [...online].map(([id, p]) => ({ id, name: p.name })),
      })
    );

    socket.on("chat:send", async (payload, ack) => {
      const reply = safeAck(ack);
      try {
        const wait = sendLimiter.check(me);
        if (wait !== null) throw new Error(`You're sending too fast. Wait ${wait}s`);
        const message = await chatService.send(me, payload?.to, payload?.body, payload?.replyTo);
        const out = {
          ...message,
          fromName: socket.data.userName as string,
          clientId: typeof payload?.clientId === "string" ? payload.clientId : undefined,
        };
        io.to(room(message.to)).to(room(me)).emit("chat:message", out);
        reply({ ok: true, message: out });
      } catch (error: any) {
        reply({ ok: false, error: publicError(error, "Couldn't send the message") });
      }
    });

    socket.on("chat:delete", async (payload, ack) => {
      const reply = safeAck(ack);
      try {
        const wait = sendLimiter.check(me);
        if (wait !== null) throw new Error(`You're sending too fast. Wait ${wait}s`);
        const deleted = await chatService.remove(me, payload?.id);
        io.to(room(deleted.to)).to(room(me)).emit("chat:deleted", deleted);
        reply({ ok: true });
      } catch (error: any) {
        reply({ ok: false, error: publicError(error, "Couldn't delete the message") });
      }
    });

    // ── Room chat ──────────────────────────────────────────────────────────
    const caller = () => ({ id: me, role: socket.data.role as string, sid: socket.data.sid as string | undefined });

    // Opening a room's chat: only someone who may open the room joins its channel.
    socket.on("room:join", async (payload, ack) => {
      const reply = safeAck(ack);
      try {
        const { roomId } = await roomChatService.access(caller(), payload?.roomId);
        socket.join(roomChannel(roomId));
        reply({ ok: true });
      } catch (error: any) {
        reply({ ok: false, error: publicError(error, "Couldn't open the room chat") });
      }
    });

    socket.on("room:leave", (payload) => {
      if (typeof payload?.roomId === "string") socket.leave(roomChannel(payload.roomId));
    });

    socket.on("room:send", async (payload, ack) => {
      const reply = safeAck(ack);
      try {
        const wait = sendLimiter.check(me);
        if (wait !== null) throw new Error(`You're sending too fast. Wait ${wait}s`);
        const message = await roomChatService.send(caller(), payload?.roomId, payload?.body, payload?.replyTo);
        const out = { ...message, clientId: typeof payload?.clientId === "string" ? payload.clientId : undefined };
        io.to(roomChannel(message.roomId)).emit("room:message", out);
        reply({ ok: true, message: out });
        // The rest of the room, wherever they are. @-mentioned members hear on
        // every tab (and get a bell notification); the others only on tabs that
        // aren't already in this room's chat, which shows the message itself.
        const told = await roomChatService.recipients(message, payload?.mentions);
        if (told?.mentioned.length) io.to(told.mentioned.map(room)).emit("room:mention", told.notice);
        if (told?.others.length) {
          io.to(told.others.map(room)).except(roomChannel(message.roomId)).emit("room:notify", told.notice);
        }
      } catch (error: any) {
        reply({ ok: false, error: publicError(error, "Couldn't send the message") });
      }
    });

    // A Google Meet started in the room: posted as its link, and everyone else
    // in the room is told on every tab, wherever they are, so they can join.
    socket.on("room:meet", async (payload, ack) => {
      const reply = safeAck(ack);
      try {
        const wait = sendLimiter.check(me);
        if (wait !== null) throw new Error(`You're sending too fast. Wait ${wait}s`);
        const message = await roomChatService.startMeeting(
          caller(),
          payload?.roomId,
          payload?.link,
          payload?.schedule
        );
        const out = { ...message, clientId: typeof payload?.clientId === "string" ? payload.clientId : undefined };
        io.to(roomChannel(message.roomId)).emit("room:message", out);
        reply({ ok: true, message: out });
        const told = await roomChatService.meetingRecipients(message, message.meeting);
        if (told?.to.length) io.to(told.to.map(room)).emit("room:meeting", told.notice);
      } catch (error: any) {
        reply({ ok: false, error: publicError(error, "Couldn't share the meeting") });
      }
    });

    // The host (or a manager) ends or cancels a shared meeting: its card shows
    // "ended" / "cancelled" for everyone in the room's chat, and every member,
    // wherever they are in the app, hears it (a cancel pops up for them).
    socket.on("room:meet-end", async (payload, ack) => {
      const reply = safeAck(ack);
      try {
        const { to, ...ended } = await roomChatService.endMeeting(caller(), payload?.id);
        io.to([roomChannel(ended.roomId), ...to.map(room)]).emit("room:meeting-ended", ended);
        reply({ ok: true, ...ended });
      } catch (error: any) {
        reply({ ok: false, error: publicError(error, "Couldn't end the meeting") });
      }
    });

    // I'm in a meeting's call (its Meet window opened from this tab), or I've
    // left it (the window closed). The last one out ends the meeting.
    const leaveCall = (id: string, grace: number) => {
      const here = inCall.get(id);
      if (!here?.delete(socket.id) || here.size) return;
      inCall.delete(id);
      clearTimeout(emptyTimers.get(id));
      emptyTimers.set(
        id,
        setTimeout(async () => {
          emptyTimers.delete(id);
          if (inCall.get(id)?.size) return;
          try {
            const ended = await roomChatService.autoEndMeeting(id);
            if (!ended) return;
            const { to, ...out } = ended;
            io.to([roomChannel(out.roomId), ...to.map(room)]).emit("room:meeting-ended", out);
          } catch (error: any) {
            console.error("Auto-ending a meeting failed:", error?.message ?? error);
          }
        }, grace)
      );
    };

    socket.on("room:meet-in", async (payload, ack) => {
      const reply = safeAck(ack);
      try {
        const id = await roomChatService.meetingInCall(caller(), payload?.id);
        clearTimeout(emptyTimers.get(id));
        emptyTimers.delete(id);
        const here = inCall.get(id) ?? new Set<string>();
        here.add(socket.id);
        inCall.set(id, here);
        reply({ ok: true });
      } catch (error: any) {
        reply({ ok: false, error: publicError(error, "Couldn't join the meeting") });
      }
    });

    socket.on("room:meet-out", (payload) => {
      if (typeof payload?.id === "string") leaveCall(payload.id, LEFT_CALL_GRACE_MS);
    });

    socket.on("room:delete", async (payload, ack) => {
      const reply = safeAck(ack);
      try {
        const wait = sendLimiter.check(me);
        if (wait !== null) throw new Error(`You're sending too fast. Wait ${wait}s`);
        const deleted = await roomChatService.remove(caller(), payload?.id);
        io.to(roomChannel(deleted.roomId)).emit("room:deleted", deleted);
        reply({ ok: true });
      } catch (error: any) {
        reply({ ok: false, error: publicError(error, "Couldn't delete the message") });
      }
    });

    // I've seen the room up to now: everyone in its chat moves my face down.
    // Only from a channel this socket was let into.
    socket.on("room:read", async (payload, ack) => {
      const reply = safeAck(ack);
      try {
        const roomId = payload?.roomId;
        if (typeof roomId !== "string" || !socket.rooms.has(roomChannel(roomId))) throw new Error("Room not found");
        const read = await roomChatService.markRead(caller(), roomId);
        io.to(roomChannel(read.roomId)).emit("room:read", read);
        // My other tabs clear the room's unread badge.
        io.to(room(me)).emit("room:read-self", { roomId: read.roomId });
        reply({ ok: true });
      } catch (error: any) {
        reply({ ok: false, error: publicError(error, "Couldn't mark the room as read") });
      }
    });

    // Only to a channel this socket was let into.
    socket.on("room:typing", (payload) => {
      const roomId = payload?.roomId;
      if (typeof roomId !== "string" || !socket.rooms.has(roomChannel(roomId))) return;
      socket.to(roomChannel(roomId)).emit("room:typing", {
        roomId,
        from: me,
        name: socket.data.userName as string,
        typing: payload?.typing === true,
      });
    });

    socket.on("chat:typing", (payload) => {
      const to = payload?.to;
      if (typeof to !== "string" || !to || to === me) return;
      io.to(room(to)).emit("chat:typing", { from: me, typing: payload?.typing === true });
    });

    socket.on("chat:read", async (payload, ack) => {
      const reply = safeAck(ack);
      try {
        const result = await chatService.markRead(me, payload?.with);
        if (result.readAt) {
          // The sender sees their messages as read; my other tabs clear the badge.
          io.to(room(result.with)).emit("chat:read", { by: me, readAt: result.readAt });
          io.to(room(me)).emit("chat:read-self", { with: result.with });
        }
        reply({ ok: true });
      } catch (error: any) {
        reply({ ok: false, error: publicError(error, "Couldn't mark as read") });
      }
    });

    socket.on("disconnect", () => {
      for (const [id, here] of inCall) if (here.has(socket.id)) leaveCall(id, GONE_GRACE_MS);
      const left = (online.get(me)?.tabs ?? 1) - 1;
      if (left > 0) {
        online.set(me, { tabs: left, name });
        return;
      }
      online.delete(me);
      socket.broadcast.emit("presence", { userId: me, name, online: false });
    });
  });

  return io;
}
