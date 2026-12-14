import { Op, QueryTypes } from "sequelize";
import { ChatMessage } from "../connection/models/chat_message";
import { User } from "../connection/models/user";
import { Database } from "../connection/db/dbConnection";

// Direct messages between two people (docs/chat-api.md). Every read is keyed on
// the caller as sender or recipient, so a person only ever sees their own
// conversations.

export const MAX_BODY = 4000;
const PAGE = 20;
const CONTACTS_PAGE = 25;
// A reply shows this much of the message it answers.
const QUOTE_LENGTH = 200;

// The system account user lists already leave out.
const HIDDEN_USER_IDS = ["2f3xfkSN5zHdYa5"];

export type ChatQuote = { id: string; from: string; body: string };

export type ChatMessageView = {
  id: string;
  from: string;
  to: string;
  body: string;
  replyTo: ChatQuote | null;
  createdAt: Date;
  readAt: Date | null;
};

const quote = (m: ChatMessage): ChatQuote => ({ id: m.id, from: m.sender_id, body: m.body.slice(0, QUOTE_LENGTH) });

const view = (m: ChatMessage, quoted?: ChatMessage | null): ChatMessageView => ({
  id: m.id,
  from: m.sender_id,
  to: m.recipient_id,
  body: m.body,
  replyTo: quoted ? quote(quoted) : null,
  createdAt: m.created_at,
  readAt: m.read_at,
});

const between = (a: string, b: string) => ({
  [Op.or]: [
    { sender_id: a, recipient_id: b },
    { sender_id: b, recipient_id: a },
  ],
});

export class ChatService {
  // Everyone you can message, `limit` at a time: newest conversation first,
  // then by name. `search` matches the name; `id` asks for one person.
  public async contacts(
    me: string,
    opts: { search?: unknown; page?: unknown; limit?: unknown; id?: unknown } = {}
  ) {
    const search = typeof opts.search === "string" ? opts.search.trim().slice(0, 100) : "";
    const id = typeof opts.id === "string" && opts.id ? opts.id : null;
    const limit = Math.min(Math.max(parseInt(String(opts.limit)) || CONTACTS_PAGE, 1), 100);
    const page = Math.max(parseInt(String(opts.page)) || 1, 1);
    const rows: any[] = await Database.getSequelize().query(
      `SELECT u.id, u.full_name AS name, u.role, u.is_shared AS "isShared",
              lm.body AS "lastBody", lm.created_at AS "lastAt", lm.sender_id AS "lastFrom",
              COALESCE(un.cnt, 0)::int AS unread
         FROM tracker.users u
         LEFT JOIN LATERAL (
           SELECT m.body, m.created_at, m.sender_id
             FROM tracker.chat_messages m
            WHERE (m.sender_id = :me AND m.recipient_id = u.id)
               OR (m.sender_id = u.id AND m.recipient_id = :me)
            ORDER BY m.created_at DESC
            LIMIT 1
         ) lm ON TRUE
         LEFT JOIN (
           SELECT sender_id, COUNT(*) AS cnt
             FROM tracker.chat_messages
            WHERE recipient_id = :me AND read_at IS NULL
            GROUP BY sender_id
         ) un ON un.sender_id = u.id
        WHERE u.id <> :me
          AND u.is_blocked = FALSE
          AND u.id NOT IN (:hidden)
          ${search ? "AND u.full_name ILIKE :pattern" : ""}
          ${id ? "AND u.id = :id" : ""}
        ORDER BY lm.created_at DESC NULLS LAST, u.full_name ASC, u.id ASC
        LIMIT :take OFFSET :skip`,
      {
        replacements: {
          me,
          hidden: HIDDEN_USER_IDS,
          // % and _ in the search are literal, not wildcards.
          pattern: `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`,
          id,
          take: limit + 1,
          skip: (page - 1) * limit,
        },
        type: QueryTypes.SELECT,
      }
    );
    const hasMore = rows.length > limit;
    const contacts = rows.slice(0, limit).map((r) => ({
      id: r.id,
      name: r.name,
      role: r.role,
      isShared: !!r.isShared,
      unread: r.unread,
      last: r.lastAt ? { body: r.lastBody, at: r.lastAt, fromMe: r.lastFrom === me } : null,
    }));
    return { contacts, hasMore, page };
  }

  // One page of a conversation, oldest first; `before` pages further back.
  public async history(me: string, other: unknown, before?: unknown) {
    const withId = await this.assertContact(me, other);
    const beforeDate = typeof before === "string" && before ? new Date(before) : null;
    const rows = await ChatMessage.findAll({
      where: {
        [Op.and]: [
          between(me, withId),
          ...(beforeDate && !isNaN(beforeDate.getTime()) ? [{ created_at: { [Op.lt]: beforeDate } }] : []),
        ],
      },
      order: [["created_at", "DESC"]],
      limit: PAGE + 1,
    });
    const page = rows.slice(0, PAGE).reverse();
    // The messages this page replies to, which may sit on an older page.
    const quotedIds = [...new Set(page.map((m) => m.reply_to_id).filter((id): id is string => !!id))];
    const quoted = quotedIds.length ? await ChatMessage.findAll({ where: { id: { [Op.in]: quotedIds } } }) : [];
    const byId = new Map(quoted.map((m) => [m.id, m]));
    return {
      messages: page.map((m) => view(m, m.reply_to_id ? byId.get(m.reply_to_id) : null)),
      hasMore: rows.length > PAGE,
    };
  }

  public async send(me: string, to: unknown, body: unknown, replyTo?: unknown) {
    const recipient = await this.assertContact(me, to);
    const text = typeof body === "string" ? body.trim() : "";
    if (!text) throw new Error("Message is empty");
    if (text.length > MAX_BODY) throw new Error(`Messages can be at most ${MAX_BODY} characters`);
    // A reply can only answer a message in this same conversation.
    const quoted =
      typeof replyTo === "string" && replyTo
        ? await ChatMessage.findOne({ where: { [Op.and]: [{ id: replyTo }, between(me, recipient)] } })
        : null;
    if (typeof replyTo === "string" && replyTo && !quoted) throw new Error("The message you replied to is gone");
    const row = await ChatMessage.create({
      sender_id: me,
      recipient_id: recipient,
      body: text,
      reply_to_id: quoted?.id ?? null,
    });
    return view(row, quoted);
  }

  // Deletes one of my own messages for both people. Replies to it keep their
  // text and lose the quote (reply_to_id is ON DELETE SET NULL). Returns what
  // both sides need to update: the conversation's new last message, and
  // whether the recipient still had it unread.
  public async remove(me: string, id: unknown) {
    if (typeof id !== "string" || !id) throw new Error("Message not found");
    const row = await ChatMessage.findOne({ where: { id, sender_id: me } });
    if (!row) throw new Error("Message not found");
    const other = row.recipient_id;
    const wasUnread = !row.read_at;
    await row.destroy();
    const latest = await ChatMessage.findOne({ where: between(me, other), order: [["created_at", "DESC"]] });
    return {
      id,
      from: me,
      to: other,
      wasUnread,
      last: latest ? { body: latest.body, at: latest.created_at, from: latest.sender_id } : null,
    };
  }

  // Marks what `other` sent me as read; returns when, or null if nothing was unread.
  public async markRead(me: string, other: unknown) {
    const withId = await this.assertContact(me, other);
    const now = new Date();
    const [count] = await ChatMessage.update(
      { read_at: now },
      { where: { sender_id: withId, recipient_id: me, read_at: null } }
    );
    return { with: withId, readAt: count ? now : null };
  }

  public async unreadCount(me: string) {
    return ChatMessage.count({ where: { recipient_id: me, read_at: null } });
  }

  private async assertContact(me: string, other: unknown): Promise<string> {
    if (typeof other !== "string" || !other || other === me || HIDDEN_USER_IDS.includes(other)) {
      throw new Error("Person not found");
    }
    const user = await User.findOne({ where: { id: other, isBlocked: false }, attributes: ["id"] });
    if (!user) throw new Error("Person not found");
    return other;
  }
}
