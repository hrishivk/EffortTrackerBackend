import http from "http";
import jwt, { JwtPayload } from "jsonwebtoken";
import { Server, Socket } from "socket.io";
import { envConfig } from "../config/env.config";
import { ALLOWED_ORIGINS } from "../config/express.config";
import { User } from "../connection/models/user";
import { ChatService } from "../service/chat.service";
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
// Twenty messages per ten seconds per person: plenty to type, not to spam.
const sendLimiter = new RateLimiter(20, 10 * 1000);

// Who is connected, with how many tabs, and their name for "Active now".
const online = new Map<string, { tabs: number; name: string }>();
const room = (userId: string) => `user:${userId}`;

type Ack = (response: { ok: boolean; error?: string; [key: string]: unknown }) => void;

// The messages a person may see. Anything else - a database or code error -
// is logged here and reaches the UI only as the generic fallback.
const USER_ERRORS = [
  /^Person not found$/,
  /^Message is empty$/,
  /^Messages can be at most \d+ characters$/,
  /^The message you replied to is gone$/,
  /^Message not found$/,
  /^You're sending too fast/,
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

const userFromCookies = (header: string | undefined): { id: string; role: string } | null => {
  const tryVerify = (token: string | undefined, secret: string | undefined) => {
    if (!token || !secret) return null;
    try {
      const decoded = jwt.verify(token, secret) as JwtPayload;
      return decoded?.id ? { id: String(decoded.id), role: String(decoded.role) } : null;
    } catch {
      return null;
    }
  };
  return (
    tryVerify(readCookie(header, "rhythmrx_auth"), envConfig.ACCESS_SECRET) ??
    tryVerify(readCookie(header, "rhythmrx_refresh_auth"), envConfig.REFRESH_SECRET)
  );
};

const safeAck = (ack: unknown): Ack => (typeof ack === "function" ? (ack as Ack) : () => undefined);

export function initChatSocket(server: http.Server): Server {
  const io = new Server(server, {
    cors: { origin: ALLOWED_ORIGINS, credentials: true },
  });

  io.use(async (socket, next) => {
    const user = userFromCookies(socket.handshake.headers.cookie);
    if (!user) return next(new Error("unauthorized"));
    const row = await User.findOne({ where: { id: user.id, isBlocked: false }, attributes: ["id", "fullName"] }).catch(
      () => null
    );
    if (!row) return next(new Error("unauthorized"));
    socket.data.userId = user.id;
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
