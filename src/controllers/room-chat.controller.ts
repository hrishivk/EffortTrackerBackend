import { Request, Response } from "express";
import { sendResponse } from "../utils/sendResponse";
import HTTP_statusCode from "../Enums/statuCode";
import { STALE_SESSION } from "../repositories/workspace.repository";
import { RoomChatService } from "../service/room-chat.service";

const roomChatService = new RoomChatService();

// A room's chat history; sending, deleting and typing go over the socket
// (socket/chat.socket.ts, docs/room-chat-api.md).
export class RoomChatController {
  public messages = async (req: Request, res: Response) => {
    try {
      const data = await roomChatService.history(
        { id: req.user?.id as string, role: req.user?.role, sid: req.user?.sid },
        req.query.room,
        req.query.before
      );
      sendResponse(res, HTTP_statusCode.OK, { success: true, message: "Messages fetched", data });
    } catch (error: any) {
      const message = error?.message;
      if (message === "Room not found") {
        sendResponse(res, HTTP_statusCode.NotFound, { success: false, message });
        return;
      }
      if (message === STALE_SESSION) {
        sendResponse(res, HTTP_statusCode.unAuthorized, { success: false, message });
        return;
      }
      console.error("[room-chat] history:", message);
      sendResponse(res, HTTP_statusCode.InternalServerError, {
        success: false,
        message: "Something went wrong with room chat",
      });
    }
  };

  // "Message info": who has seen one message, and when.
  public info = async (req: Request, res: Response) => {
    try {
      const data = await roomChatService.info(
        { id: req.user?.id as string, role: req.user?.role, sid: req.user?.sid },
        req.query.id
      );
      sendResponse(res, HTTP_statusCode.OK, { success: true, message: "Message info fetched", data });
    } catch (error: any) {
      const message = error?.message;
      if (message === "Message not found") {
        sendResponse(res, HTTP_statusCode.NotFound, { success: false, message });
        return;
      }
      if (message === STALE_SESSION) {
        sendResponse(res, HTTP_statusCode.unAuthorized, { success: false, message });
        return;
      }
      console.error("[room-chat] info:", message);
      sendResponse(res, HTTP_statusCode.InternalServerError, {
        success: false,
        message: "Something went wrong with room chat",
      });
    }
  };

  // My unread room messages, per room: the badges on the sidebar and room chat.
  public unread = async (req: Request, res: Response) => {
    try {
      const data = await roomChatService.unreadCounts(req.user?.id as string);
      sendResponse(res, HTTP_statusCode.OK, { success: true, message: "Unread counts fetched", data });
    } catch (error: any) {
      console.error("[room-chat] unread:", error?.message);
      sendResponse(res, HTTP_statusCode.InternalServerError, {
        success: false,
        message: "Something went wrong with room chat",
      });
    }
  };
}
