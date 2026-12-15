import expres, { Application, Router } from "express";
import { userController } from "../controllers/user.Controller";
import { roleGuards } from "../middlewares/verifyRole";
import { WorkspaceController } from "../controllers/workspace.controller";
import { ReportController } from "../controllers/report.controller";
import { SuperAdminController } from "../controllers/super-admin.controller";
import { CredentialController } from "../controllers/credential.controller";
import { ChatController } from "../controllers/chat.controller";
import { RoomChatController } from "../controllers/room-chat.controller";
export class UserRoute {
  private router: Router = expres.Router();
  private controller = new userController();
  private spController = new SuperAdminController();
  private credentialController = new CredentialController();
  private chatController = new ChatController();
  private roomChatController = new RoomChatController();
  private workspaceController = new WorkspaceController();
  private reportController = new ReportController();
  constructor() {
    this.router.get("/list-projects", roleGuards.allAcess, this.controller.listProjects);
    // The cards above the project list. Same handler as /role-sp; the stats are
    // scoped by the same visibility rule as /list-projects, so a USER or
    // DEVLOPER only counts the projects they are on.
    this.router.get("/project-stats", roleGuards.allAcess, this.spController.projectStats);
    // The caller's own dashboard: the SP charts' numbers, for their tasks only.
    this.router.get("/my-dashboard", roleGuards.allAcess, this.spController.myDashboard);
    // The credentials vault: each person's own, never anyone else's
    // (docs/credentials-vault-api.md).
    this.router.get("/credentials", roleGuards.allAcess, this.credentialController.list);
    this.router.get("/credentials/reveal", roleGuards.allAcess, this.credentialController.reveal);
    this.router.post("/credentials", roleGuards.allAcess, this.credentialController.create);
    this.router.patch("/credentials", roleGuards.allAcess, this.credentialController.update);
    this.router.delete("/credentials", roleGuards.allAcess, this.credentialController.remove);
    this.router.post("/credentials/send-code", roleGuards.allAcess, this.credentialController.sendCode);
    this.router.post("/credentials/verify-code", roleGuards.allAcess, this.credentialController.verifyCode);
    this.router.post("/credentials/lock", roleGuards.allAcess, this.credentialController.lock);
    // Chat: contacts and history here; live messages over the socket
    // (docs/chat-api.md).
    this.router.get("/chat/contacts", roleGuards.allAcess, this.chatController.contacts);
    this.router.get("/chat/messages", roleGuards.allAcess, this.chatController.messages);
    this.router.get("/chat/unread-count", roleGuards.allAcess, this.chatController.unreadCount);
    // A room's group chat; the room's own access rule applies (docs/room-chat-api.md).
    this.router.get("/room-messages", roleGuards.allAcess, this.roomChatController.messages);
    this.router.get("/room-message-info", roleGuards.allAcess, this.roomChatController.info);
    // My unseen messages per room; they stay until I open that room's chat.
    this.router.get("/room-messages/unread", roleGuards.allAcess, this.roomChatController.unread);
    this.router.post("/task", roleGuards.allAcess, this.controller.task);
    // Excel import. allAcess here and narrowed to SP/AM in the controller, so
    // the 403 carries { message } like the rest of the import's errors.
    this.router.post("/task/bulk", roleGuards.allAcess, this.controller.bulkTask);
    this.router.get("/task-list", roleGuards.allAcess, this.controller.taskList);
    this.router.patch("/task-lock", roleGuards.allAcess, this.controller.taskLock);
    this.router.patch("/updateTask", roleGuards.allAcess, this.controller.statusUpdate);

    // Add one subtask to a task that already exists — the list view's "add
    // subtask" row. Separate from POST /task because the parent supplies
    // project_id, room_id and position; see UserService.addSubtask.
    this.router.post("/task/subtask", roleGuards.allAcess, this.controller.addSubtask);

    // Deleting a MAIN task deletes its subtasks with it; deleting a subtask
    // takes nothing else. allAcess here, narrowed in UserService.deleteTask to
    // the task's owners — deliberately stricter than the read rule, since on a
    // room board "anyone who can see it" must not mean "anyone can destroy it".
    this.router.delete("/task", roleGuards.allAcess, this.controller.deleteTask);
    // Several at once, { ids: [...] }; each id gets deleteTask's own checks.
    this.router.post("/tasks/bulk-delete", roleGuards.allAcess, this.controller.bulkDeleteTasks);

    // Push a task's deadline, with a required reason, recorded as an event
    // rather than a silent edit of due_date. See UserService.extendTask.
    this.router.post("/task/extend", roleGuards.allAcess, this.controller.extendTask);

    // Task comments — on the tasks row, not a table of their own. A subtask is
    // already a row in tasks, so one column covers the main task and any
    // subtask alike.
    //
    // No GET on purpose: comments come back nested inside /task-list. These
    // three writes exist rather than letting the client PATCH the array
    // because a whole-array write from a browser loses comments that landed
    // concurrently and lets anyone rewrite someone else's.
    //
    // allAcess here, narrowed in TaskCommentService to "anyone who can read
    // the task" — the same rule /task-list applies — so a 403 arrives inside
    // the { success, message } envelope rather than as the middleware's bare
    // { error }.
    this.router.post("/task-comment", roleGuards.allAcess, this.controller.addTaskComment);
    this.router.patch("/task-comment", roleGuards.allAcess, this.controller.updateTaskComment);
    this.router.delete("/task-comment", roleGuards.allAcess, this.controller.deleteTaskComment);

    // Board Groups — a group lane lives alongside the four status lanes
    // Registered before the single-board route so the literal path is never
    // read as anything else if /task-groups ever gains a :param form.
    this.router.get("/task-groups/all", roleGuards.allAcess, this.controller.listAllTaskGroups);
    this.router.get("/task-groups", roleGuards.allAcess, this.controller.listTaskGroups);
    this.router.post("/task-groups", roleGuards.allAcess, this.controller.createTaskGroup);
    this.router.patch("/task-groups", roleGuards.allAcess, this.controller.updateTaskGroup);
    this.router.delete("/task-groups", roleGuards.allAcess, this.controller.deleteTaskGroup);

    // Workspaces / Rooms / Room members — backs /:role/workspace-setup.
    //
    // Mounted on /role-user (like /task-groups and /list-projects) rather than
    // branched per role: SP and AM both open the wizard. The guard here is
    // allAcess so a room member can READ the workspace they were assigned to;
    // the SP/AM-only rule for writes is enforced in WorkspaceService, which
    // keeps a 403 inside the { success, message } envelope instead of the
    // middleware's bare { error }.

    // The manager picker behind the "mark completed" button next to the
    // workspace status. Registered BEFORE /workspaces so the literal path is
    // never read as a workspace id by a future /workspaces/:id route.
    //
    // allAcess here and narrowed to SP/AM in the service, like every other
    // workspace write: only those two can complete a workspace, so only they
    // have any use for the list.
    this.router.get("/workspaces/notify-targets", roleGuards.allAcess, this.workspaceController.getNotifyTargets);

    // The Announce it strip. The one route in the app where the CLIENT raises a
    // notification rather than reading one, so the service validates hard and
    // writes nothing on a bad request.
    this.router.post("/workspaces/notify-completed", roleGuards.allAcess, this.workspaceController.notifyCompleted);

    // Assigned managers: other AMs the creator hands the workspace's rights to.
    // allAcess here and narrowed in the service: reading the list needs manage
    // rights, while assigning, removing and the candidate picker are creator
    // (or SP) only.
    this.router.get("/workspaces/managers", roleGuards.allAcess, this.workspaceController.getManagers);
    this.router.post("/workspaces/managers", roleGuards.allAcess, this.workspaceController.assignManagers);
    this.router.delete("/workspaces/managers", roleGuards.allAcess, this.workspaceController.removeManager);
    // Same handler as the DELETE, for clients that cannot send a DELETE body.
    this.router.post("/workspaces/managers/unassign", roleGuards.allAcess, this.workspaceController.removeManager);
    this.router.get("/workspaces/manager-candidates", roleGuards.allAcess, this.workspaceController.getManagerCandidates);

    this.router.get("/workspaces", roleGuards.allAcess, this.workspaceController.getWorkspaces);
    this.router.post("/workspaces", roleGuards.allAcess, this.workspaceController.createWorkspace);
    this.router.patch("/workspaces", roleGuards.allAcess, this.workspaceController.updateWorkspace);
    this.router.delete("/workspaces", roleGuards.allAcess, this.workspaceController.deleteWorkspace);

    // Join with a workspace key. allAcess by design — this is the one workspace
    // endpoint meant for someone who is NOT yet a member. A correct key creates
    // a pending request, so reaching it grants nothing on its own; the service
    // rate-limits it per user.
    this.router.post("/workspaces/join", roleGuards.allAcess, this.workspaceController.joinWorkspace);

    this.router.get("/rooms", roleGuards.allAcess, this.workspaceController.getRooms);
    this.router.post("/rooms", roleGuards.allAcess, this.workspaceController.createRoom);
    this.router.patch("/rooms", roleGuards.allAcess, this.workspaceController.updateRoom);
    this.router.delete("/rooms", roleGuards.allAcess, this.workspaceController.deleteRoom);

    // GET and PATCH are the manager's approval queue. Guarded by allAcess here
    // and narrowed to SP/AM in the service, same as the other writes, so a 403
    // arrives inside the { success, message } envelope.
    this.router.get("/room-members", roleGuards.allAcess, this.workspaceController.getRoomMembers);
    this.router.post("/room-members", roleGuards.allAcess, this.workspaceController.addRoomMember);
    this.router.patch("/room-members", roleGuards.allAcess, this.workspaceController.decideRoomMember);
    this.router.delete("/room-members", roleGuards.allAcess, this.workspaceController.removeRoomMember);

    // Leave Management
    this.router.post("/leave/apply", roleGuards.allAcess, this.controller.applyLeave);
    this.router.get("/leave/my-leaves", roleGuards.allAcess, this.controller.getMyLeaves);
    this.router.get("/leave/balance", roleGuards.allAcess, this.controller.getLeaveBalance);
    this.router.get("/leave/pending-manager", roleGuards.AdminOrManager, this.controller.getPendingForManager);
    this.router.patch("/leave/manager-action", roleGuards.AdminOrManager, this.controller.managerAction);
    this.router.get("/leave/pending-admin", roleGuards.AdminOrSuperAdmin, this.controller.getPendingForAdmin);
    this.router.patch("/leave/admin-action", roleGuards.AdminOrSuperAdmin, this.controller.adminAction);
    this.router.patch("/leave/cancel", roleGuards.allAcess, this.controller.cancelLeave);

    // Notifications
    this.router.get("/notifications", roleGuards.allAcess, this.controller.getNotifications);
    this.router.get("/notifications/count", roleGuards.allAcess, this.controller.getNotificationCount);
    this.router.patch("/notifications/read", roleGuards.allAcess, this.controller.markNotificationRead);
    this.router.patch("/notifications/read-all", roleGuards.allAcess, this.controller.markAllNotificationsRead);

    // Release announcements (What's New). POST is SP only, narrowed in the
    // controller; the notifications it creates flow through the routes above.
    this.router.post("/announcements", roleGuards.allAcess, this.controller.createAnnouncement);
    this.router.get("/announcements/latest", roleGuards.allAcess, this.controller.getLatestAnnouncement);

    // Attendance
    this.router.post("/attendance", this.controller.recordAttendance);
    this.router.get("/attendance/my", roleGuards.allAcess, this.controller.getMyAttendance);
    // The individual report (§1), at the prefix a USER or DEVLOPER already
    // uses. Same handler as /role-am and /role-sp: the prefix says which
    // screen, ReportService says who may read whose numbers. Without this a
    // person could not open their own report without calling a manager route.
    //
    // No team report here on purpose — a USER manages nobody, and §3 answers
    // that with a 403 rather than a team of one.
    this.router.get("/reports/user", roleGuards.allAcess, this.reportController.userReport);
    // A room's chart, for anyone who can open the room (every role uses this prefix for rooms).
    this.router.get("/reports/room", roleGuards.allAcess, this.reportController.roomReport);
  }
  public getRouter(): Router {
    return this.router;
  }
}
