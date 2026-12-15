import { Op, QueryTypes } from "sequelize";
import { Database } from "../connection/db/dbConnection";
import { Room } from "../connection/models/room";
import { Workspace } from "../connection/models/workspace";
import { RoomMessage } from "../connection/models/room_message";
import { RoomRead } from "../connection/models/room_read";
import { RoomMessageSeen } from "../connection/models/room_message_view";
import { RoomMeeting } from "../connection/models/room_meeting";
import { User } from "../connection/models/user";
import { NotificationRepository } from "../repositories/notification.repository";
import { WorkspaceRepository } from "../repositories/workspace.repository";
import { WorkspaceService } from "./workspace.service";
import { MAX_BODY } from "./chat.service";

// A room's group chat (docs/room-chat-api.md). Every call first asks the room's
// own access rule (WorkspaceService.roomAccess): SP, the workspace's managers,
// and the room's active members - with the private-workspace key gate - so
// chat never shows a room to anyone the room page wouldn't.

const PAGE = 30;
// A reply shows this much of the message it answers.
const QUOTE_LENGTH = 200;

// One message can mention at most this many people by name.
const MAX_MENTIONS = 50;
// "@all" on its own (not inside an email or "@allison"): mentions the whole room.
const MENTION_ALL = /(^|[^\w@.])@all(?![\w@]|[.-]\w)/i;
// A Google Meet meeting: meet.google.com/abc-defg-hij, nothing after the code
// but an optional query (?authuser=…, dropped).
const MEET_LINK = /^(?:https?:\/\/)?meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})\/?(?:\?\S*)?$/i;
// A scheduled meeting's name, and how far ahead it can be.
const MAX_MEETING_TITLE = 120;
const MAX_SCHEDULE_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;
// Scheduled meetings announced per scheduler tick.
const DUE_MEETINGS_PER_TICK = 50;
// One read records a seen time for at most this many messages.
const MAX_VIEWS_PER_READ = 200;
// A notification quotes this much of the message.
const EXCERPT_LENGTH = 140;

const workspaceService = new WorkspaceService();
const workspaceRepository = new WorkspaceRepository();
const notificationRepo = new NotificationRepository();

// What a member who isn't in the room's chat is told about a new message:
// `room:notify`, or `room:mention` when it @-mentions them.
export type RoomNotice = {
  roomId: string;
  roomName: string;
  workspaceId: string;
  workspaceName: string;
  messageId: string;
  from: string;
  fromName: string;
  body: string;
};

export type RoomCaller = { id: string; role?: string; sid?: string };

type Names = Map<string, string>;

export type RoomQuote = { id: string; from: string; fromName: string; body: string };

// Someone has seen the room's messages up to readAt.
export type RoomReadView = { userId: string; name: string; readAt: Date };

export type RoomMessageInfo = {
  id: string;
  sentAt: Date;
  // seenAt is null for reads from before seen times were kept.
  seen: { userId: string; name: string; seenAt: Date | null }[];
  notSeen: { userId: string; name: string }[];
};

export type RoomMessageView = {
  id: string;
  roomId: string;
  from: string;
  fromName: string;
  body: string;
  replyTo: RoomQuote | null;
  createdAt: Date;
  // A Google Meet shared in the chat: whether, when and by whom it was ended.
  meeting?: RoomMeetingState;
};

export type RoomMeetingState = {
  endedAt: Date | null;
  endedBy: string | null;
  endedByName: string | null;
  // Scheduled: when it starts (null for one started there and then) and its name.
  scheduledFor: Date | null;
  title: string | null;
};

// What a room hears about a meeting: started now, scheduled for later, or a
// scheduled one starting.
export type RoomMeetingNotice = RoomNotice & {
  phase: "started" | "scheduled" | "starting";
  scheduledFor: Date | null;
  title: string | null;
};

const stateOf = (r: RoomMeeting, names: Names): RoomMeetingState => ({
  endedAt: r.ended_at,
  endedBy: r.ended_by,
  endedByName: r.ended_by ? (names.get(r.ended_by) ?? "Someone") : null,
  scheduledFor: r.scheduled_for,
  title: r.title,
});

// The page's meetings, by message id, with who ended them.
const meetingsOf = async (messageIds: string[]): Promise<Map<string, RoomMeetingState>> => {
  if (!messageIds.length) return new Map();
  const rows = await RoomMeeting.findAll({ where: { message_id: { [Op.in]: messageIds } } });
  const names = await namesOf(rows.map((r) => r.ended_by).filter((id): id is string => !!id));
  return new Map(rows.map((r) => [r.message_id, stateOf(r, names)]));
};

// A meeting's optional schedule: { at: ISO time, title }. No `at` means now.
const parseSchedule = (schedule: unknown): { at: Date | null; title: string | null } => {
  const input = (schedule && typeof schedule === "object" ? schedule : {}) as { at?: unknown; title?: unknown };
  const title =
    typeof input.title === "string" && input.title.trim() ? input.title.trim().slice(0, MAX_MEETING_TITLE) : null;
  if (input.at === undefined || input.at === null || input.at === "") return { at: null, title };
  const at = typeof input.at === "string" ? new Date(input.at) : null;
  if (!at || isNaN(at.getTime())) throw new Error("Pick a valid date and time");
  const now = Date.now();
  // A minute's grace for a time picked as "now".
  if (at.getTime() < now - 60_000) throw new Error("Pick a time in the future");
  if (at.getTime() > now + MAX_SCHEDULE_AHEAD_MS) throw new Error("Meetings can be scheduled up to a year ahead");
  return { at, title };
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
    const { roomId: id, workspaceId } = await this.access(caller, roomId);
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
    const meetings = await meetingsOf(page.map((m) => m.id));
    return {
      messages: page.map((m) => {
        const message = view(m, names, m.reply_to_id ? byId.get(m.reply_to_id) : null);
        const meeting = meetings.get(m.id);
        return meeting ? { ...message, meeting } : message;
      }),
      hasMore: rows.length > PAGE,
      // Lets a link that only knows the room (a mention notification) find its workspace.
      workspaceId,
      // How far everyone has read; only with the newest page, older ones don't need it.
      ...(beforeDate ? {} : { reads: await this.reads(id) }),
    };
  }

  // Each person's read position in a room, with their name.
  private async reads(roomId: string): Promise<RoomReadView[]> {
    const rows = await RoomRead.findAll({ where: { room_id: roomId } });
    const names = await namesOf(rows.map((r) => r.user_id));
    return rows.map((r) => ({ userId: r.user_id, name: names.get(r.user_id) ?? "Someone", readAt: r.last_read_at }));
  }

  // How many messages in each of my rooms I haven't seen: other people's,
  // after my read position (or, for a room I've never opened, after I joined
  // it). Only rooms I'm an active member of; rooms with none are left out.
  // Kept in the database, so the counts survive logging out.
  public async unreadCounts(userId: string): Promise<{ roomId: string; workspaceId: string; count: number }[]> {
    const rows: any[] = await Database.getSequelize().query(
      `SELECT m.room_id AS "roomId", r.workspace_id AS "workspaceId", COUNT(*)::int AS count
         FROM tracker.room_members rm
         JOIN tracker.rooms r ON r.id = rm.room_id
         JOIN tracker.room_messages m ON m.room_id = rm.room_id AND m.sender_id <> :me
         LEFT JOIN tracker.room_reads rr ON rr.room_id = rm.room_id AND rr.user_id = :me
        WHERE rm.user_id = :me
          AND rm.status = 'active'
          AND m.created_at > COALESCE(rr.last_read_at, rm.decided_at, rm.created_at)
        GROUP BY m.room_id, r.workspace_id`,
      { replacements: { me: userId }, type: QueryTypes.SELECT }
    );
    return rows;
  }

  // I've seen everything in the room up to now. Only moves forward.
  public async markRead(caller: RoomCaller, roomId: unknown): Promise<RoomReadView & { roomId: string }> {
    const { roomId: id } = await this.access(caller, roomId);
    const now = new Date();
    const [row, created] = await RoomRead.findOrCreate({
      where: { room_id: id, user_id: caller.id },
      defaults: { room_id: id, user_id: caller.id, last_read_at: now },
    });
    // The messages this read passes over, for each one's "Message info". The
    // first read of a room covers only its newest messages.
    const since = created ? null : row.last_read_at;
    if (!created && row.last_read_at < now) await row.update({ last_read_at: now });
    const passed = await RoomMessage.findAll({
      where: {
        room_id: id,
        sender_id: { [Op.ne]: caller.id },
        created_at: since ? { [Op.gt]: since, [Op.lte]: now } : { [Op.lte]: now },
      },
      attributes: ["id"],
      order: [["created_at", "DESC"]],
      limit: MAX_VIEWS_PER_READ,
    });
    if (passed.length) {
      await RoomMessageSeen.bulkCreate(
        passed.map((m) => ({ message_id: m.id, user_id: caller.id, seen_at: now })),
        { ignoreDuplicates: true }
      );
    }
    const names = await namesOf([caller.id]);
    return { roomId: id, userId: caller.id, name: names.get(caller.id) ?? "Someone", readAt: row.last_read_at };
  }

  // "Message info": who in the room has seen one message, and when. Anyone who
  // can open the room may ask. Reads from before seen times were kept still
  // count as seen, without a time.
  public async info(caller: RoomCaller, messageId: unknown): Promise<RoomMessageInfo> {
    if (typeof messageId !== "string" || !messageId) throw new Error("Message not found");
    const message = await RoomMessage.findByPk(messageId);
    if (!message) throw new Error("Message not found");
    // Someone who can no longer open the room gets the same answer.
    const access = await this.access(caller, message.room_id).catch(() => null);
    if (!access) throw new Error("Message not found");

    const [members, views, reads] = await Promise.all([
      workspaceRepository.activeRoomMemberIds(message.room_id),
      RoomMessageSeen.findAll({ where: { message_id: message.id } }),
      RoomRead.findAll({ where: { room_id: message.room_id } }),
    ]);
    const seenAt = new Map<string, Date | null>(views.map((v) => [v.user_id, v.seen_at]));
    for (const r of reads) {
      if (!seenAt.has(r.user_id) && r.last_read_at >= message.created_at) seenAt.set(r.user_id, null);
    }
    seenAt.delete(message.sender_id);
    const notSeen = members.filter((id) => id !== message.sender_id && !seenAt.has(id));
    const names = await namesOf([...seenAt.keys(), ...notSeen]);
    const name = (id: string) => names.get(id) ?? "Someone";
    return {
      id: message.id,
      sentAt: message.created_at,
      seen: [...seenAt]
        .map(([userId, at]) => ({ userId, name: name(userId), seenAt: at }))
        // Newest first; the ones without a time last.
        .sort((a, b) => (b.seenAt?.getTime() ?? 0) - (a.seenAt?.getTime() ?? 0)),
      notSeen: notSeen.map((userId) => ({ userId, name: name(userId) })).sort((a, b) => a.name.localeCompare(b.name)),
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

  // A Google Meet in the room: the meeting's link posted as a message, which
  // the chat shows as a "Join meeting" card. Only real Meet links, so the card
  // can't be pointed anywhere else.
  // With `schedule.at`, it's for later: the room is told now, and again when
  // it starts (startDueMeetings).
  public async startMeeting(caller: RoomCaller, roomId: unknown, link: unknown, schedule?: unknown) {
    const match = typeof link === "string" ? MEET_LINK.exec(link.trim()) : null;
    if (!match) throw new Error("That isn't a Google Meet link");
    const { at, title } = parseSchedule(schedule);
    const message = await this.send(caller, roomId, `https://meet.google.com/${match[1].toLowerCase()}`);
    await RoomMeeting.create({ message_id: message.id, room_id: message.roomId, scheduled_for: at, title });
    const meeting: RoomMeetingState = {
      endedAt: null,
      endedBy: null,
      endedByName: null,
      scheduledFor: at,
      title,
    };
    return { ...message, meeting };
  }

  // Marks a shared meeting ended: its host (who shared it) or the workspace's
  // managers and SP. Ending it again changes nothing.
  public async endMeeting(caller: RoomCaller, messageId: unknown) {
    if (typeof messageId !== "string" || !messageId) throw new Error("Meeting not found");
    const meeting = await RoomMeeting.findByPk(messageId);
    const message = meeting ? await RoomMessage.findByPk(messageId) : null;
    if (!meeting || !message) throw new Error("Meeting not found");
    // Someone who can no longer open the room gets the same answer.
    const access = await this.access(caller, message.room_id).catch(() => null);
    if (!access) throw new Error("Meeting not found");
    if (message.sender_id !== caller.id && !access.canManage) {
      throw new Error("Only the host or a manager can end this meeting");
    }
    return this.finishMeeting(meeting, message, caller.id);
  }

  // Someone may say they're in (or have left) a meeting's call: anyone who can
  // open its room, while it's running (not ended, and not still to come).
  public async meetingInCall(caller: RoomCaller, messageId: unknown): Promise<string> {
    if (typeof messageId !== "string" || !messageId) throw new Error("Meeting not found");
    const meeting = await RoomMeeting.findByPk(messageId);
    if (!meeting || meeting.ended_at) throw new Error("Meeting not found");
    const access = await this.access(caller, meeting.room_id).catch(() => null);
    if (!access) throw new Error("Meeting not found");
    return meeting.message_id;
  }

  // Everyone from the app has left the call: the meeting ended, by nobody in
  // particular. Null when it already ended (or was never there).
  public async autoEndMeeting(messageId: string) {
    const meeting = await RoomMeeting.findByPk(messageId);
    const message = meeting ? await RoomMessage.findByPk(messageId) : null;
    if (!meeting || !message || meeting.ended_at) return null;
    // A scheduled meeting someone peeked into early isn't over before it starts.
    if (meeting.scheduled_for && meeting.scheduled_for > new Date()) return null;
    return this.finishMeeting(meeting, message, null);
  }

  // Ends it (once) and says who to tell; endedBy null: the call emptied.
  private async finishMeeting(meeting: RoomMeeting, message: RoomMessage, endedBy: string | null) {
    const already = !!meeting.ended_at;
    if (!already) await meeting.update({ ended_at: new Date(), ended_by: endedBy });
    const names = await namesOf(meeting.ended_by ? [meeting.ended_by] : []);
    const state = stateOf(meeting, names);
    // Ended before its time: it was cancelled.
    const cancelled = !!state.scheduledFor && !!state.endedAt && state.endedAt < state.scheduledFor;
    const told = already ? null : await this.meetingEndedRecipients(message, state, endedBy, cancelled);
    return {
      id: message.id,
      roomId: message.room_id,
      meeting: state,
      cancelled,
      roomName: told?.roomName ?? null,
      workspaceName: told?.workspaceName ?? null,
      // Everyone in the room but whoever ended it, wherever they are in the
      // app, not only those with the room's chat open. Not sent to clients.
      to: told?.to ?? [],
    };
  }

  // Who hears that a meeting ended: the room's members (the host too, when a
  // manager ended it) but not the one who ended it. A cancelled scheduled
  // meeting also goes in their bell, as its scheduling did. Never throws.
  private async meetingEndedRecipients(
    row: RoomMessage,
    state: RoomMeetingState,
    endedBy: string | null,
    cancelled: boolean
  ): Promise<{ to: string[]; roomName: string; workspaceName: string } | null> {
    try {
      const message = view(row, await namesOf([row.sender_id]));
      const told = await this.recipients(message, []);
      if (!told) return null;
      const to = [message.from, ...told.mentioned, ...told.others].filter((id) => id !== endedBy);
      if (cancelled && to.length) {
        const what = state.title ? `"${state.title}"` : "a Google Meet";
        await notificationRepo
          .createMany(to, {
            type: "room_meeting_cancelled",
            title: "Meeting Cancelled",
            message: `${state.endedByName ?? "Someone"} cancelled ${what} in room "${told.notice.roomName}"`,
            reference_id: message.roomId,
          })
          .catch((error: any) => console.error("Notification (room_meeting_cancelled) failed:", error?.message));
      }
      return { to, roomName: told.notice.roomName, workspaceName: told.notice.workspaceName };
    } catch (error: any) {
      console.error("Meeting ended notice failed:", error?.message ?? error);
      return null;
    }
  }

  // Everyone in the room but the host hears a meeting started or scheduled:
  // live, and in the bell. Never throws, like recipients().
  public async meetingRecipients(
    message: RoomMessageView,
    meeting: RoomMeetingState
  ): Promise<{ to: string[]; notice: RoomMeetingNotice } | null> {
    const told = await this.recipients(message, []);
    if (!told) return null;
    const to = [...told.mentioned, ...told.others];
    const scheduled = !!meeting.scheduledFor;
    const what = meeting.title ? `"${meeting.title}"` : "a Google Meet";
    try {
      await notificationRepo.createMany(to, {
        type: scheduled ? "room_meeting_scheduled" : "room_meeting",
        title: scheduled ? "Meeting Scheduled" : "Meeting Started",
        message: scheduled
          ? `${message.fromName} scheduled ${what} in room "${told.notice.roomName}"`
          : `${message.fromName} started ${what} in room "${told.notice.roomName}": ${message.body}`,
        reference_id: message.roomId,
      });
    } catch (error: any) {
      console.error("Notification (room_meeting) failed:", error?.message ?? error);
    }
    return {
      to,
      notice: {
        ...told.notice,
        phase: scheduled ? "scheduled" : "started",
        scheduledFor: meeting.scheduledFor,
        title: meeting.title,
      },
    };
  }

  // Scheduled meetings whose time has come: each is claimed once (so two
  // ticks, or two servers, never announce it twice) and the whole room, host
  // included, is told it's starting: live, and in the bell. Ended ones are
  // skipped. The socket layer calls this on a timer and sends the notices.
  public async startDueMeetings(): Promise<{ to: string[]; notice: RoomMeetingNotice }[]> {
    const due = await RoomMeeting.findAll({
      where: { scheduled_for: { [Op.lte]: new Date() }, reminded_at: null, ended_at: null },
      order: [["scheduled_for", "ASC"]],
      limit: DUE_MEETINGS_PER_TICK,
    });
    const out: { to: string[]; notice: RoomMeetingNotice }[] = [];
    for (const meeting of due) {
      try {
        const [claimed] = await RoomMeeting.update(
          { reminded_at: new Date() },
          { where: { message_id: meeting.message_id, reminded_at: null } }
        );
        if (!claimed) continue;
        const row = await RoomMessage.findByPk(meeting.message_id);
        if (!row) continue;
        const message = view(row, await namesOf([row.sender_id]));
        const told = await this.recipients(message, []);
        if (!told) continue;
        const to = [message.from, ...told.mentioned, ...told.others];
        const what = meeting.title ? `"${meeting.title}"` : "A Google Meet";
        await notificationRepo
          .createMany(to, {
            type: "room_meeting_starting",
            title: "Meeting Starting",
            message: `${what} in room "${told.notice.roomName}" is starting now`,
            reference_id: message.roomId,
          })
          .catch((error: any) => console.error("Notification (room_meeting_starting) failed:", error?.message));
        out.push({
          to,
          notice: { ...told.notice, phase: "starting", scheduledFor: meeting.scheduled_for, title: meeting.title },
        });
      } catch (error: any) {
        console.error("Scheduled meeting failed:", error?.message ?? error);
      }
    }
    return out;
  }

  // Who to tell about a sent message, and what. Only the room's active members,
  // never the sender, so neither a notice nor a mention can carry an excerpt to
  // someone who can't read the room.
  //  - mentioned: the @-mentioned members; each also gets a bell notification.
  //  - others: everyone else in the room; a live notice only, no bell, so a
  //    busy room doesn't bury the bell.
  // Never throws: a failed notification must not fail a message already sent.
  public async recipients(
    message: RoomMessageView,
    mentionIds: unknown
  ): Promise<{ mentioned: string[]; others: string[]; notice: RoomNotice } | null> {
    try {
      const members = (await workspaceRepository.activeRoomMemberIds(message.roomId)).filter(
        (id) => id !== message.from
      );
      if (!members.length) return null;
      const inRoom = new Set(members);
      const asked = Array.isArray(mentionIds)
        ? [...new Set(mentionIds.filter((id): id is string => typeof id === "string" && !!id))].slice(
            0,
            MAX_MENTIONS
          )
        : [];
      // "@all" in the text mentions everyone in the room.
      const mentioned = MENTION_ALL.test(message.body) ? members : asked.filter((id) => inRoom.has(id));
      const others = members.filter((id) => !mentioned.includes(id));

      const room = await Room.findByPk(message.roomId, { attributes: ["id", "name", "workspace_id"] });
      if (!room) return null;
      const workspace = await Workspace.findByPk(room.workspace_id, { attributes: ["id", "name"] });
      const excerpt =
        message.body.length > EXCERPT_LENGTH ? `${message.body.slice(0, EXCERPT_LENGTH)}...` : message.body;

      if (mentioned.length) {
        await notificationRepo.createMany(mentioned, {
          type: "room_chat_mention",
          title: "You Were Mentioned",
          message: `${message.fromName} mentioned you in room "${room.name}": ${excerpt}`,
          reference_id: room.id,
        });
      }
      return {
        mentioned,
        others,
        notice: {
          roomId: room.id,
          roomName: room.name,
          workspaceId: room.workspace_id,
          workspaceName: workspace?.name ?? "",
          messageId: message.id,
          from: message.from,
          fromName: message.fromName,
          body: excerpt,
        },
      };
    } catch (error: any) {
      console.error("Room chat notifications failed:", error?.message ?? error);
      return null;
    }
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
