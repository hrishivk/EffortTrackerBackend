import { Request, Response } from "express";
import { sendResponse } from "../utils/sendResponse";
import HTTP_statusCode from "../Enums/statuCode";
import { CredentialService, NOT_FOUND, VERIFY_REQUIRED } from "../service/credential.service";

const credentialService = new CredentialService();

const credentialErrorCode = (message?: string): HTTP_statusCode => {
  if (!message) return HTTP_statusCode.InternalServerError;
  if (message === NOT_FOUND || message === "Project not found") return HTTP_statusCode.NotFound;
  // The UI asks for the emailed code on this one.
  if (message === VERIFY_REQUIRED) return HTTP_statusCode.NoAccess;
  if (message.startsWith("Too many codes")) return HTTP_statusCode.TooManyRequests;
  if (message.startsWith("Session expired")) return HTTP_statusCode.unAuthorized;
  // A setup problem, not a secret: say so rather than "something went wrong".
  if (message === "Credentials vault is not configured") return HTTP_statusCode.ServiceUnavailabe;
  if (
    message.endsWith("is required") ||
    message.endsWith("must be text") ||
    message.includes("characters or fewer") ||
    message === "Incorrect code" ||
    message.startsWith("That code has expired") ||
    message.startsWith("Too many wrong codes") ||
    message === "Request a new code first" ||
    message === "No email address on your account"
  )
    return HTTP_statusCode.BadRequest;
  return HTTP_statusCode.InternalServerError;
};

const caller = (req: Request) => ({
  id: req.user?.id as string,
  role: req.user?.role,
  sid: req.user?.sid,
});

const handle =
  (message: string, run: (req: Request) => Promise<unknown>, status = HTTP_statusCode.OK) =>
  async (req: Request, res: Response) => {
    try {
      const data = await run(req);
      sendResponse(res, status, { success: true, message, data });
    } catch (error: any) {
      const code = credentialErrorCode(error?.message);
      sendResponse(res, code, {
        success: false,
        // A crypto or database failure says nothing about the vault's insides.
        message: code === HTTP_statusCode.InternalServerError ? "Something went wrong with the vault" : error.message,
      });
    }
  };

// Each handler acts only on the caller's own credentials.
export class CredentialController {
  public list = handle("Credentials fetched", (req) => credentialService.list(caller(req)));
  public reveal = handle("Credential revealed", (req) => credentialService.reveal(caller(req), req.query.id));
  public create = handle(
    "Credential saved",
    (req) => credentialService.create(caller(req), req.body ?? {}),
    HTTP_statusCode.CREATED
  );
  public update = handle("Credential updated", (req) =>
    credentialService.update(caller(req), req.query.id, req.body ?? {})
  );
  public remove = handle("Credential deleted", (req) => credentialService.remove(caller(req), req.query.id));
  public sendCode = handle("Code sent", (req) => credentialService.sendCode(caller(req)));
  public verifyCode = handle("Verified", (req) => credentialService.verifyCode(caller(req), req.body?.code));
  public lock = handle("Locked", (req) => credentialService.lock(caller(req)));
}
