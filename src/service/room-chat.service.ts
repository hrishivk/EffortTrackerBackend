import { Op } from "sequelize";
import { RoomMessage } from "../connection/models/room_message";
import { User } from "../connection/models/user";
import { WorkspaceService } from "./workspace.service";
import { MAX_BODY } from "./chat.service";

// A room's group chat (docs/room-chat-api.md). Every call first asks the room's
// own access rule (WorkspaceService.roomAccess): SP, the workspace's managers,
// and the room's active members - with the private-workspace key gate - so
// chat never shows a room to anyone the room page wouldn't.

const PAGE = 30;
// A reply shows this much of the message it answers.
const QUOTE_LENGTH = 200;

const workspaceService = new WorkspaceService();

export type RoomCaller = { id: string; role?: string; sid?: string };

type Names = Map<string, string>;

export type RoomQuote = { id: string; from: string; fromName: string; body: string };

export type RoomMessageView = {
  id: string;
  roomId: string;
  from: string;
  fromName: string;
  body: string;
  replyTo: RoomQuote | null;
  createdAt: Date;
};

const namesOf = async (ids: string[]): Promise<Names> => {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const users = await User.findAll({ where: { id: { [Op.in]: unique } }, attributes: ["id", "fullName"] });
  return new Map(users.map((u: any) => [u.id, u.fullName]));
};

const view = (m: RoomMessage, names: Names, quoted?: RoomMessage | null): RoomMessageView => ({
  id: m.id,
  roomId: m.room_id,
  from: m.sender_id,
  fromName: names.get(m.sender_id) ?? "Someone",
  body: m.body,
  replyTo: quoted
    ? {
        id: quoted.id,
        from: quoted.sender_id,
        fromName: names.get(quoted.sender_id) ?? "Someone",
        body: quoted.body.slice(0, QUOTE_LENGTH),
      }
    : null,
  createdAt: m.created_at,
});

export class RoomChatService {
  public access(caller: RoomCaller, roomId: unknown) {
    return workspaceService.roomAccess(caller.id, caller.role, typeof roomId === "string" ? roomId : "", caller.sid);
  }

  // One page of the room, oldest first; `before` pages further back.
  public async history(caller: RoomCaller, roomId: unknown, before?: unknown) {
    const { roomId: id } = await this.access(caller, roomId);
    const beforeDate = typeof before === "string" && before ? new Date(before) : null;
    const rows = await RoomMessage.findAll({
      where: {
        room_id: id,
        ...(beforeDate && !isNaN(beforeDate.getTime()) ? { created_at: { [Op.lt]: beforeDate } } : {}),
      },
      order: [["created_at", "DESC"]],
      limit: PAGE + 1,
    });
    const page = rows.slice(0, PAGE).reverse();
    // The messages this page replies to, which may sit on an older page.
    const quotedIds = [...new Set(page.map((m) => m.reply_to_id).filter((q): q is string => !!q))];
    const quoted = quotedIds.length ? await RoomMessage.findAll({ where: { id: { [Op.in]: quotedIds } } }) : [];
    const byId = new Map(quoted.map((m) => [m.id, m]));
    const names = await namesOf([...page.map((m) => m.sender_id), ...quoted.map((m) => m.sender_id)]);
    return {
      messages: page.map((m) => view(m, names, m.reply_to_id ? byId.get(m.reply_to_id) : null)),
      hasMore: rows.length > PAGE,
    };
  }

  public async send(caller: RoomCaller, roomId: unknown, body: unknown, replyTo?: unknown) {
    const { roomId: id } = await this.access(caller, roomId);
    const text = typeof body === "string" ? body.trim() : "";
    if (!text) throw new Error("Message is empty");
    if (text.length > MAX_BODY) throw new Error(`Messages can be at most ${MAX_BODY} characters`);
    // A reply can only answer a message in this same room.
    const quoted =
      typeof replyTo === "string" && replyTo ? await RoomMessage.findOne({ where: { id: replyTo, room_id: id } }) : null;
    if (typeof replyTo === "string" && replyTo && !quoted) throw new Error("The message you replied to is gone");
    const row = await RoomMessage.create({
      room_id: id,
      sender_id: caller.id,
      body: text,
      reply_to_id: quoted?.id ?? null,
    });
    const names = await namesOf([caller.id, ...(quoted ? [quoted.sender_id] : [])]);
    return view(row, names, quoted);
  }

  // The sender deletes their own message; the workspace's managers (and SP)
  // may delete anyone's. Replies keep their text and lose the quote.
  public async remove(caller: RoomCaller, id: unknown) {
    if (typeof id !== "string" || !id) throw new Error("Message not found");
    const row = await RoomMessage.findByPk(id);
    if (!row) throw new Error("Message not found");
    // Someone who can no longer open the room gets the same answer.
    const access = await this.access(caller, row.room_id).catch(() => null);
    if (!access || (row.sender_id !== caller.id && !access.canManage)) throw new Error("Message not found");
    await row.destroy();
    return { id, roomId: row.room_id };
  }
}
