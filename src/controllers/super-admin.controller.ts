import { Request, Response, NextFunction } from "express";
import { userService } from "../service/user.service";
import HTTP_statusCode from "../Enums/statuCode";
import { ProjectPatchDTO } from "../types/project.types";
import { sendResponse } from "../utils/sendResponse";
import { superAdminService } from "../service/super-admin.service";
import _ from "lodash";
import { normalizeUserPayload } from "../utils/userPayload";
import { toUserDetailsView } from "../utils/userDetailsView";
import { UNDER_AGE_MESSAGE } from "../utils/userValidation";
import { orgErrorCode } from "./org.controller";
import { parseDateRange } from "../utils/dateRange";

const SuperAdminService = new superAdminService();

// from + to on the dashboard tiles: both or neither, like task-list. Neither
// leaves the tile on its old all-time reading.
const optionalRange = (from: unknown, to: unknown) =>
  from === undefined && to === undefined ? undefined : parseDateRange(from, to);
const EDIT_USER_STATUS: Record<string, number> = {
  "User id is required": HTTP_statusCode.BadRequest,
  "User not found": HTTP_statusCode.NotFound,
  "You do not have access to this user": HTTP_statusCode.NoAccess,

  "Full name is required": HTTP_statusCode.BadRequest,
  "Full name may only contain letters and spaces": HTTP_statusCode.BadRequest,
  "Email is required": HTTP_statusCode.BadRequest,
  "Email is not valid": HTTP_statusCode.BadRequest,
  "Email already exists.": HTTP_statusCode.Conflict,
  "Employee ID already exists.": HTTP_statusCode.Conflict,
  "Contact number must be exactly 10 digits": HTTP_statusCode.BadRequest,
  [UNDER_AGE_MESSAGE]: HTTP_statusCode.BadRequest,

  "Role is not valid": HTTP_statusCode.BadRequest,
  "You cannot change your own role": HTTP_statusCode.NoAccess,
  "Only a super admin can assign the SP role": HTTP_statusCode.NoAccess,
  "An admin manager may only assign the USER or DEVLOPER role": HTTP_statusCode.NoAccess,
  "An admin manager cannot change the role of this user": HTTP_statusCode.NoAccess,
  "An admin manager cannot change the reporting manager": HTTP_statusCode.NoAccess,
  "An admin manager cannot change the shared flag": HTTP_statusCode.NoAccess,
  "Reporting manager not found": HTTP_statusCode.BadRequest,
  "A user cannot report to themselves": HTTP_statusCode.BadRequest,
  "This reporting manager would create a loop in the reporting line": HTTP_statusCode.BadRequest,
  "Department not found": HTTP_statusCode.BadRequest,
  "You can only assign departments you are linked to": HTTP_statusCode.NoAccess,

  "Password is required.": HTTP_statusCode.BadRequest,

  "A shared user must be assigned to at least one domain": HTTP_statusCode.BadRequest,
  "You can only assign domains you are linked to": HTTP_statusCode.NoAccess,
};

                            
const EDIT_USER_STATUS_PREFIXES: Array<[string, number]> = [
  ["Password must ", HTTP_statusCode.BadRequest],
  ["Blood group must be one of", HTTP_statusCode.BadRequest],
  ["Date of birth must be", HTTP_statusCode.BadRequest],
  ["Joining date must be", HTTP_statusCode.BadRequest],
  ["Project not found:", HTTP_statusCode.BadRequest],
  ["Domain not found:", HTTP_statusCode.BadRequest],
];

const editUserStatus = (message: string): number => {
  if (EDIT_USER_STATUS[message]) return EDIT_USER_STATUS[message];
  const prefixed = EDIT_USER_STATUS_PREFIXES.find(([prefix]) =>
    message?.startsWith(prefix),
  );
  return prefixed ? prefixed[1] : HTTP_statusCode.InternalServerError;
};

export class SuperAdminController {
    public async user(req: Request, res: Response) {
    try {
      const manager_id = req.user?.id;
      const data = await SuperAdminService.addUser(
        normalizeUserPayload(req.body) as any,
        manager_id,
        req.user?.role,
      );
      sendResponse(res, HTTP_statusCode.CREATED, {
        success: true,
        message: "User created successfully",
        data,
      });
    } catch (error: any) {
      const statusMap: Record<string, number> = {
        "Email already exists.": HTTP_statusCode.Conflict,
        "Employee ID already exists.": HTTP_statusCode.Conflict,
        "Password is required.": HTTP_statusCode.BadRequest,
        [UNDER_AGE_MESSAGE]: HTTP_statusCode.BadRequest,
        "A shared user must be assigned to at least one domain": HTTP_statusCode.BadRequest,
        "You can only assign domains you are linked to": HTTP_statusCode.NoAccess,
        "Reporting manager not found": HTTP_statusCode.BadRequest,
        "Department not found": HTTP_statusCode.BadRequest,
        "You can only assign departments you are linked to": HTTP_statusCode.NoAccess,
      };
      sendResponse(res, statusMap[error.message] || HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "User creation failed",
      });
    }
  }
  
  public async upsertDomain(req: Request, res: Response) {
    try {
      const body = req.body ?? {};
      const { id, name, description, assigned_am_ids } = body;
      const currentUserId = req.user?.id as string;
      const currentUserRole = req.user?.role as string;
      // Key-presence for the org-view fields, so an edit that leaves them out
      // never clears a parent or head set elsewhere. camelCase accepted too.
      const pick = (snake: string, camel: string) =>
        snake in body ? body[snake] : camel in body ? body[camel] : undefined;
      const data = await SuperAdminService.upsertDomain(
        {
          userId: id,
          name,
          description,
          assigned_am_ids,
          parent_id: pick("parent_id", "parentId"),
          head_user_id: pick("head_user_id", "headUserId"),
          sort_order: pick("sort_order", "sortOrder"),
        },
        currentUserId,
        currentUserRole,
      );
      sendResponse(res, id ? HTTP_statusCode.OK : HTTP_statusCode.CREATED, {
        success: true,
        message: id ? "Domain updated successfully" : "Domain created successfully",
        data,
      });
    } catch (error: any) {
      const statusMap: Record<string, number> = {
        "Domain not found": HTTP_statusCode.NotFound,
        "Domain with this name already exists": HTTP_statusCode.Conflict,
        "Domain name is required": HTTP_statusCode.BadRequest,
        "Authenticated user is required": HTTP_statusCode.unAuthorized,
        "sort_order must be a whole number": HTTP_statusCode.BadRequest,
        "A department cannot be its own parent": HTTP_statusCode.BadRequest,
        "Parent department not found": HTTP_statusCode.BadRequest,
        "This parent would create a loop in the department tree": HTTP_statusCode.BadRequest,
        "Department head not found": HTTP_statusCode.BadRequest,
        "The department head must belong to the department": HTTP_statusCode.BadRequest,
      };
      sendResponse(res, statusMap[error.message] || HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Domain operation failed",
      });
    }
  }

  public async deleteDomain(req: Request, res: Response) {
    try {
      const { id } = req.query;
      const currentUserId = req.user?.id as string;
      const currentUserRole = req.user?.role as string;
      const data = await SuperAdminService.deleteDomain(
        id as string,
        currentUserId,
        currentUserRole,
      );
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Domain deleted successfully",
        data,
      });
    } catch (error: any) {
      const statusMap: Record<string, number> = {
        "Domain not found": HTTP_statusCode.NotFound,
        "Domain id is required": HTTP_statusCode.BadRequest,
        "You don't have permission to delete this domain.": HTTP_statusCode.NoAccess,
        "You can only delete domains you created": HTTP_statusCode.NoAccess,
      };
      sendResponse(res, statusMap[error.message] || HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Domain deletion failed",
      });
    }
  }
  public async fetchDomain(req: Request, res: Response) {
    try {
      const currentUserId = req.user?.id as string;
      const currentUserRole = req.user?.role as string;
      const isSharedParam = (req.query.isShared ?? req.query.is_shared) as string | undefined;
      const isShared = String(isSharedParam) === "true";
      const data = await SuperAdminService.getAllDomain(currentUserId, currentUserRole, isShared);
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Fetched successful",
        data,
      });
    } catch (error:any) {
      sendResponse(res, HTTP_statusCode.unAuthorized, {
        success: false,
        message: error.message || "Fetching failed",
      });
    }
  }
  // GET /role-user/my-dashboard - counts, monthly trend, project split, recent
  // activity and the caller's own performance row, all for their tasks alone.
  public async myDashboard(req: Request, res: Response) {
    try {
      const data = await SuperAdminService.getMyDashboard(req.user?.id as string);
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Dashboard fetched successfully",
        data,
      });
    } catch (error: any) {
      sendResponse(res, HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Fetching dashboard failed",
      });
    }
  }

  public async projectStats(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      const userRole = req.user?.role;
      const domainId = req.query.domain_id as string | undefined;
      if (domainId) await SuperAdminService.departmentScope(domainId, userId, userRole);
      const data = await SuperAdminService.getProjectStats(userId, userRole, domainId || undefined);
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Stats fetched successfully",
        data,
      });
    } catch (error: any) {
      sendResponse(res, orgErrorCode(error) ?? HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Fetching stats failed",
      });
    }
  }


  public async fetchProject(req: Request, res: Response) {
    try {
      const { id } = req.query;
      const data = await SuperAdminService.getProject(
        id as string,
        req.user?.id,
        req.user?.role,
      );
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Project fetched successfully",
        data,
      });
    } catch (error: any) {
      const statusMap: Record<string, number> = {
        "Project not found": HTTP_statusCode.NotFound,
        "Project id is required": HTTP_statusCode.BadRequest,
      };
      sendResponse(res, statusMap[error.message] || HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Fetching project failed",
      });
    }
  }

  public async fetchDomainProject(req:Request,res:Response){
    try {
      const data=await SuperAdminService.getAllDomainProject()
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Listed Sucessfully",
        data,
      });
    } catch (error:any) {
        sendResponse(res, HTTP_statusCode.unAuthorized, {
        success: false,
        message: error.message || "Fetching failed",
      });
    }
  }
  
  public async patchProject(req: Request, res: Response) {
    try {
      const id = (req.query.id as string) || req.body?.id;
      if (!id) {
        sendResponse(res, HTTP_statusCode.BadRequest, {
          success: false,
          message: "Project id is required",
        });
        return;
      }
      const body = req.body ?? {};
      const patch: ProjectPatchDTO = {};
      if ("name" in body) patch.name = body.name;
      if ("description" in body) patch.description = body.description;
      if ("domain_id" in body) patch.domain_id = body.domain_id;
      if ("client_department" in body)
        patch.client_department = body.client_department;
      if ("start_date" in body) patch.start_date = body.start_date;
      if ("end_date" in body) patch.end_date = body.end_date;
      if ("status" in body) patch.status = body.status;
      if ("extension_reason" in body)
        patch.extension_reason = body.extension_reason;

      const data = await SuperAdminService.patchProject(
        id,
        patch,
        req.user?.id,
        req.user?.role,
      );
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Project updated successfully",
        data,
      });
    } catch (error: any) {
      const message = String(error.message ?? "");
      const statusMap: Record<string, number> = {
        "Project not found": HTTP_statusCode.NotFound,
        "Domain not found": HTTP_statusCode.NotFound,
        "Project with this name already exists": HTTP_statusCode.Conflict,
      };
      const statusCode =
        error.name === "ProjectValidationError"
          ? HTTP_statusCode.BadRequest
          : statusMap[message] ||
        (message.startsWith("Nothing to update") ||
        message.startsWith("Invalid status") ||
        message === "Project id is required" ||
        message === "Project name is required" ||
        message === "Domain is required" ||
        message === "End date cannot be before start date"
          ? HTTP_statusCode.BadRequest
          : HTTP_statusCode.InternalServerError);
      sendResponse(res, statusCode, {
        success: false,
        message: message || "Updating project failed",
      });
    }
  }

  public async upsertProject(req: Request, res: Response) {
    try {
      const { id, name, description, domain_id, client_department, start_date, end_date, status } = req.body;
      const created_by = req.user?.id;
      const data = await SuperAdminService.upsertProject({
        id, name, description, domain_id, client_department, start_date, end_date, status, created_by,
      });
      sendResponse(res, id ? HTTP_statusCode.OK : HTTP_statusCode.CREATED, {
        success: true,
        message: id ? "Project updated successfully" : "Project created successfully",
        data,
      });
    } catch (error: any) {
      const statusMap: Record<string, number> = {
        "Project not found": HTTP_statusCode.NotFound,
        "Domain not found": HTTP_statusCode.NotFound,
        "Project with this name already exists": HTTP_statusCode.Conflict,
        "Project name is required": HTTP_statusCode.BadRequest,
        "Domain is required": HTTP_statusCode.BadRequest,
      };
      sendResponse(res, statusMap[error.message] || HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Project operation failed",
      });
    }
  }

  public async deleteProject(req: Request, res: Response) {
    try {
      const { id } = req.query;
      const data = await SuperAdminService.deleteProject(id as string);
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Project deleted successfully",
        data,
      });
    } catch (error: any) {
      const statusMap: Record<string, number> = {
        "Project not found": HTTP_statusCode.NotFound,
        "Project id is required": HTTP_statusCode.BadRequest,
      };
      sendResponse(res, statusMap[error.message] || HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Project deletion failed",
      });
    }
  }
  public async updateProjectStatus(req: Request, res: Response) {
    try {
      const { id } = req.query;
      const { status } = req.body;
      const data = await SuperAdminService.updateProjectStatus(id as string, status, req.user?.id);
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Project status updated successfully",
        data,
      });
    } catch (error: any) {
      const statusMap: Record<string, number> = {
        "Project not found": HTTP_statusCode.NotFound,
        "Project id is required": HTTP_statusCode.BadRequest,
        "Status is required": HTTP_statusCode.BadRequest,
        "Invalid status. Must be: active, on_hold, paused, completed": HTTP_statusCode.BadRequest,
      };
      sendResponse(res, statusMap[error.message] || HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Status update failed",
      });
    }
  }

  public async fetchUsers(req:Request,res:Response){
    try {
      const { search, role, isBlocked, project_id, page, limit, is_shared, domain_id, manager_id } = req.query;
      const userRole = req.user?.role;
      const userId = req.user?.id;

      const data = await SuperAdminService.getAllUsers({
        search: search as string,
        role: role as string,
        isBlocked: isBlocked as string,
        project_id: project_id as string,
        // The AM caller's own team scoping — not the ?manager_id= filter.
        manager_id: userRole === "AM" ? userId : undefined,
        is_shared:
          is_shared === undefined ? undefined : String(is_shared),
        department_user_ids: await SuperAdminService.departmentScope(domain_id, userId, userRole),
        reports_to: typeof manager_id === "string" && manager_id.trim() ? manager_id.trim() : undefined,
        page: Math.max(parseInt(page as string) || 1, 1),
        limit: Math.min(Math.max(parseInt(limit as string) || 10, 1), 100),
      });

      const users = data.users.map((user: any) => ({
        ..._.pick(user, ["id", "fullName", "email", "role", "department", "lastSeenAt", "is_shared"]),
        projects: user.projects?.map((p: any) => _.pick(p, ["id", "name"])),
        domains: user.is_shared
          ? user.assignedDomains?.map((d: any) => _.pick(d, ["id", "name"])) ?? []
          : undefined,
        // Org view
        domain_id: user.domain_id ?? null,
        domainName: user.primaryDomain?.name ?? null,
        manager_id: user.manager_id ?? null,
        managerName: user.manager?.fullName ?? null,
        jobTitle: user.job_title ?? null,
        avatar: null,
      }));

      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Fetched successful",
        data: {
          users,
          totalRecords: data.totalRecords,
          totalPages: data.totalPages,
          currentPage: data.currentPage,
        },
      });
    } catch (error:any) {
       sendResponse(res, orgErrorCode(error) ?? HTTP_statusCode.unAuthorized, {
        success: false,
        message: error.message || "Fetching failed",
      });
    }
  }
  public async getUser(req:Request,res:Response){
    try {
      const id = req.user?.id;
      const result = await SuperAdminService.getUserById(id as string);

      if (!result || !result.user) {
        sendResponse(res, HTTP_statusCode.NotFound, {
          success: false,
          message: "User not found",
        });
        return;
      }

      const plain = result.user.get({ plain: true }) as any;
      const manager = plain.manager;

      const response = {
        ..._.pick(plain, [
          "id", "fullName", "email", "role", "department",
          "isBlocked", "lastSeenAt",
        ]),
        employeeId: plain.employee_id,
        jobTitle: plain.job_title,
        dateOfBirth: plain.date_of_birth,
        bloodGroup: plain.blood_group,
        contactNumber: plain.contact_number,
        joiningDate: plain.joining_date,
        workSchedule: plain.work_schedule,
        reportingManager: manager
          ? _.pick(manager, ["id", "fullName", "job_title"])
          : null,
        departmentMembers: result.departmentMembers,
        projects: plain.projects?.map((p: any) => _.pick(p, ["id", "name"])),
      };

      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        data: response,
      });
    } catch (error:any) {
    sendResponse(res, HTTP_statusCode.unAuthorized, {
        success: false,
        message: error.message || "Fetching user failed",
      });
    }

  }

  public async getUserDetails(req: Request, res: Response) {
    try {
      const { id } = req.query;
      const user = await SuperAdminService.getUserDetails(
        id as string,
        req.user?.id,
        req.user?.role,
      );

      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Fetched successful",
        data: toUserDetailsView(user),
      });
    } catch (error: any) {
      sendResponse(res, editUserStatus(error.message), {
        success: false,
        message: error.message || "Fetching user details failed",
      });
    }
  }
  public async getTaskCount(req:Request,res:Response){
    try {
      const {role,date}=req.query
      const range = optionalRange(req.query.from, req.query.to);
      const userIds = await SuperAdminService.teamScope(
        req.query.domain_id,
        req.user?.id,
        req.user?.role,
      );
      const data=await SuperAdminService.countTask(role as string,date as string,{ userIds, range })
        sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Task counted successful",
         data,
      });
    } catch (error:any) {
    sendResponse(res, orgErrorCode(error) ?? HTTP_statusCode.unAuthorized, {
        success: false,
        message: error.message || "Fetching user failed",
      });
    }
  }

  public async getTaskCompletionTrend(req: Request, res: Response) {
    try {
      const userIds = await SuperAdminService.teamScope(
        req.query.domain_id,
        req.user?.id,
        req.user?.role,
      );
      const data = await SuperAdminService.getTaskCompletionTrend(userIds);
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Task completion trend fetched successfully",
        data,
      });
    } catch (error: any) {
      sendResponse(res, HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Fetching task completion trend failed",
      });
    }
  }

  public async getTeamPerformance(req: Request, res: Response) {
    try {
      const range = optionalRange(req.query.from, req.query.to);
      const userIds = await SuperAdminService.teamScope(
        req.query.domain_id,
        req.user?.id,
        req.user?.role,
      );
      // ?page= or ?limit= asks for one ranked page; neither keeps the full list.
      const { page, limit } = req.query;
      const paging =
        page !== undefined || limit !== undefined
          ? {
              page: Math.max(parseInt(page as string) || 1, 1),
              limit: Math.min(Math.max(parseInt(limit as string) || 10, 1), 100),
            }
          : undefined;
      const data = await SuperAdminService.getTeamPerformance({ userIds, range }, paging);
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Team performance fetched successfully",
        data,
      });
    } catch (error: any) {
      sendResponse(res, orgErrorCode(error) ?? HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Fetching team performance failed",
      });
    }
  }

  // GET /tasks-by-project?limit=4[&domain_id=][&from=&to=] - the dashboard's
  // project split: the biggest `limit` projects, the rest folded into one row.
  public async getTasksByProject(req: Request, res: Response) {
    try {
      const range = optionalRange(req.query.from, req.query.to);
      const userIds = await SuperAdminService.teamScope(
        req.query.domain_id,
        req.user?.id,
        req.user?.role,
      );
      const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 4, 1), 20);
      const data = await SuperAdminService.getTasksByProject({ userIds, range }, limit);
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Tasks by project fetched successfully",
        data,
      });
    } catch (error: any) {
      sendResponse(res, orgErrorCode(error) ?? HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Fetching tasks by project failed",
      });
    }
  }

  public async getRecentActivity(req: Request, res: Response) {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 10;
      const userIds = await SuperAdminService.teamScope(
        req.query.domain_id,
        req.user?.id,
        req.user?.role,
      );
      const data = await SuperAdminService.getRecentActivity(limit, userIds);
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Recent activity fetched successfully",
        data,
      });
    } catch (error: any) {
      sendResponse(res, orgErrorCode(error) ?? HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Fetching recent activity failed",
      });
    }
  }

  public async getUpcomingDeadlines(req: Request, res: Response) {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 10;
      const userIds = await SuperAdminService.teamScope(
        req.query.domain_id,
        req.user?.id,
        req.user?.role,
      );
      const data = await SuperAdminService.getUpcomingDeadlines(limit, userIds);
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Upcoming deadlines fetched successfully",
        data,
      });
    } catch (error: any) {
      sendResponse(res, orgErrorCode(error) ?? HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Fetching upcoming deadlines failed",
      });
    }
  }
  public async deleteUser(req:Request,res:Response){
    try {
      const {id}=req.query
      const data=await SuperAdminService.deletetUserById(id as string)
        sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Fetched successful",
        data,
      });
    } catch (error:any) {
      console.log(error)
    sendResponse(res, HTTP_statusCode.unAuthorized, {
        success: false,
        message: error.message || "Fetching user failed",
      });
    }

  }
  public async unBlock(req:Request,res:Response){
    try {
      const {id}=req.query
      const data=await SuperAdminService.unBlockUserById(id as string)
        sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "unblocked successfully",
        data,
      });
    } catch (error:any) {
    sendResponse(res, HTTP_statusCode.unAuthorized, {
        success: false,
        message: error.message || "unblock user failed",
      });
    }

  }
  public async blockUser(req:Request,res:Response){
    try {

      const {id}=req.query
      const data=await SuperAdminService.BlockUserById(id as string)
      console.log(data)
        sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "blocked successful",
        data,
      });
    } catch (error:any) {
    sendResponse(res, HTTP_statusCode.unAuthorized, {
        success: false,
        message: error.message || "blocked failed",
      });
    }

  }

  public async updateUser(req: Request, res: Response) {
    try {
      const user = await SuperAdminService.updateOneUser(
        normalizeUserPayload(req.body),
        req.user?.id,
        req.user?.role,
      );
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "User updated successfully",
        data: toUserDetailsView(user),
      });
    } catch (error: any) {
      sendResponse(res, editUserStatus(error.message), {
        success: false,
        message: error.message || "User edit failed",
      });
    }
  }


  public async resetUserPassword(req: Request, res: Response) {
    try {
      const { id, password } = req.body ?? {};
      const user = await SuperAdminService.resetUserPassword(
        id,
        password,
        req.user?.id,
        req.user?.role,
      );
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Password updated successfully",
        data: toUserDetailsView(user),
      });
    } catch (error: any) {
      sendResponse(res, editUserStatus(error.message), {
        success: false,
        message: error.message || "Password update failed",
      });
    }
  }

  public async assignMembers(req: Request, res: Response) {
    try {
      const { project_id, user_ids } = req.body;
      const callerRole = req.user?.role;
      const callerId = req.user?.id;
      let finalUserIds = [...user_ids];
      if (callerRole === "AM" && callerId && !finalUserIds.includes(callerId)) {
        finalUserIds.push(callerId);
      }

      const data = await SuperAdminService.assignProjectMembers(project_id, finalUserIds, callerId);
      if (callerRole === "AM" && callerId) {
        await SuperAdminService.assignProjectDomainToUser(project_id, callerId);
      }

      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Members assigned successfully",
        data,
      });
    } catch (error: any) {
      const statusMap: Record<string, number> = {
        "Project not found": HTTP_statusCode.NotFound,
        "Project id is required": HTTP_statusCode.BadRequest,
        "At least one user is required": HTTP_statusCode.BadRequest,
      };
      sendResponse(res, statusMap[error.message] || HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Member assignment failed",
      });
    }
  }

  public async removeMembers(req: Request, res: Response) {
    try {
      const { project_id, user_ids } = req.body;
      const data = await SuperAdminService.removeProjectMembers(project_id, user_ids, req.user?.id);
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Members removed successfully",
        data,
      });
    } catch (error: any) {
      const statusMap: Record<string, number> = {
        "Project not found": HTTP_statusCode.NotFound,
        "No members found to remove": HTTP_statusCode.NotFound,
        "Project id is required": HTTP_statusCode.BadRequest,
        "At least one user is required": HTTP_statusCode.BadRequest,
      };
      sendResponse(res, statusMap[error.message] || HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Member removal failed",
      });
    }
  }

  public async getMembers(req: Request, res: Response) {
    try {
      const { project_id } = req.query;
      const data = await SuperAdminService.getProjectMembers(project_id as string);
      sendResponse(res, HTTP_statusCode.OK, {
        success: true,
        message: "Members fetched successfully",
        data,
      });
    } catch (error: any) {
      const statusMap: Record<string, number> = {
        "Project not found": HTTP_statusCode.NotFound,
        "Project id is required": HTTP_statusCode.BadRequest,
      };
      sendResponse(res, statusMap[error.message] || HTTP_statusCode.InternalServerError, {
        success: false,
        message: error.message || "Fetching members failed",
      });
    }
  }

}
