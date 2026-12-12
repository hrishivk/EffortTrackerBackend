import { Request, Response } from "express";
import { sendResponse } from "../utils/sendResponse";
import HTTP_statusCode from "../Enums/statuCode";
import { ChatService } from "../service/chat.service";

const chatService = new ChatService();

// Loading contacts and history; sending, typing and read receipts go over the
// socket (socket/chat.socket.ts).
const handle =
  (message: string, run: (req: Request, me: string) => Promise<unknown>) =>
  async (req: Request, res: Response) => {
    try {
      const data = await run(req, req.user?.id as string);
      sendResponse(res, HTTP_statusCode.OK, { success: true, message, data });
    } catch (error: any) {
      const notFound = error?.message === "Person not found";
      sendResponse(res, notFound ? HTTP_statusCode.NotFound : HTTP_statusCode.InternalServerError, {
        success: false,
        message: notFound ? error.message : "Something went wrong with chat",
      });
    }
  };

export class ChatController {
  public contacts = handle("Contacts fetched", (req, me) =>
    chatService.contacts(me, {
      search: req.query.search,
      page: req.query.page,
      limit: req.query.limit,
      id: req.query.id,
    })
  );
  public messages = handle("Messages fetched", (req, me) =>
    chatService.history(me, req.query.with, req.query.before)
  );
  public unreadCount = handle("Unread count fetched", async (_req, me) => ({
    count: await chatService.unreadCount(me),
  }));
}
