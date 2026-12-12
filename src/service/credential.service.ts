import crypto from "crypto";
import { Credential } from "../connection/models/credential";
import { CredentialVerification } from "../connection/models/credential_verification";
import { Project } from "../connection/models/project";
import { User } from "../connection/models/user";
import { superAdminRepository } from "../repositories/super-admin.repository";
import { RateLimiter } from "../utils/rateLimiter";
import { sendVaultCodeEmail } from "../utils/mailer";
import { decryptOptional, decryptSecret, encryptOptional, encryptSecret } from "../utils/vaultCrypto";

// The credentials vault (docs/credentials-vault-api.md). Every query is keyed
// on the caller as owner, so nobody - SP included - can list, read, change or
// delete anyone else's credentials; another person's id simply is not found.
//
// A confidential credential's secret, edit and delete need this session to be
// unlocked by an emailed 6-digit code.

const CODE_TTL_MS = 10 * 60 * 1000;
const UNLOCK_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
// Five codes per user per 15 minutes: enough for a typo'd address or a slow
// inbox, not enough to flood anyone's mail.
const sendLimiter = new RateLimiter(5, 15 * 60 * 1000);

const SuperAdminRepository = new superAdminRepository();

export const NOT_FOUND = "Credential not found";
export const VERIFY_REQUIRED = "Verify with the code sent to your email first";

export type CredentialInput = {
  title?: unknown;
  url?: unknown;
  username?: unknown;
  secret?: unknown;
  notes?: unknown;
  project_id?: unknown;
  is_confidential?: unknown;
};

type Caller = { id: string; role?: string; sid?: string };

const text = (value: unknown, field: string, max: number): string => {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new Error(`${field} must be text`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new Error(`${field} must be ${max} characters or fewer`);
  return trimmed;
};

const hashCode = (sid: string, code: string) =>
  crypto.createHash("sha256").update(`${sid}:${code}`).digest("hex");

const sameHash = (a: string, b: string) =>
  a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export class CredentialService {
  private requireSid(caller: Caller): string {
    if (!caller.sid) throw new Error("Session expired. Please sign in again");
    return caller.sid;
  }

  public async unlockedUntil(caller: Caller): Promise<Date | null> {
    if (!caller.sid) return null;
    const row = await CredentialVerification.findOne({
      where: { session_id: caller.sid, user_id: caller.id },
    });
    return row?.unlocked_until && row.unlocked_until.getTime() > Date.now() ? row.unlocked_until : null;
  }

  private async assertUnlocked(caller: Caller) {
    if (!(await this.unlockedUntil(caller))) throw new Error(VERIFY_REQUIRED);
  }

  private async findOwned(caller: Caller, id: unknown): Promise<Credential> {
    if (typeof id !== "string" || !id) throw new Error(NOT_FOUND);
    const row = await Credential.findOne({ where: { id, owner_id: caller.id } });
    if (!row) throw new Error(NOT_FOUND);
    return row;
  }

  // A credential can name only a project its owner can see.
  private async projectId(caller: Caller, value: unknown): Promise<string | null> {
    if (value === undefined || value === null || value === "") return null;
    if (typeof value !== "string") throw new Error("Project not found");
    const project = await SuperAdminRepository.findProjectDetail(value, caller.id, caller.role);
    if (!project) throw new Error("Project not found");
    return value;
  }

  private view(row: any) {
    return {
      id: row.id,
      title: row.title,
      url: row.url ?? "",
      projectId: row.project_id,
      projectName: row.project?.name ?? null,
      isConfidential: row.is_confidential,
      // A confidential username shows only after unlocking, through reveal.
      username: row.is_confidential ? null : decryptOptional(row.username_enc),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public async list(caller: Caller) {
    const rows = await Credential.findAll({
      where: { owner_id: caller.id },
      include: [{ model: Project, as: "project", attributes: ["name"] }],
      order: [["title", "ASC"]],
    });
    return {
      credentials: rows.map((r) => this.view(r.get({ plain: true }))),
      unlockedUntil: await this.unlockedUntil(caller),
    };
  }

  public async reveal(caller: Caller, id: unknown) {
    const row = await this.findOwned(caller, id);
    if (row.is_confidential) await this.assertUnlocked(caller);
    return {
      username: decryptOptional(row.username_enc),
      secret: decryptSecret(row.secret_enc),
      notes: decryptOptional(row.notes_enc),
    };
  }

  public async create(caller: Caller, input: CredentialInput) {
    const title = text(input.title, "Title", 150);
    const secret = text(input.secret, "Password / secret", 5000);
    if (!title) throw new Error("Title is required");
    if (!secret) throw new Error("Password / secret is required");
    const row = await Credential.create({
      owner_id: caller.id,
      project_id: await this.projectId(caller, input.project_id),
      title,
      url: text(input.url, "URL", 500) || null,
      username_enc: encryptOptional(text(input.username, "Username", 500)),
      secret_enc: encryptSecret(secret),
      notes_enc: encryptOptional(text(input.notes, "Notes", 5000)),
      is_confidential: input.is_confidential === true,
    });
    return { id: row.id };
  }

  // Fields left out keep their value.
  public async update(caller: Caller, id: unknown, input: CredentialInput) {
    const row = await this.findOwned(caller, id);
    if (row.is_confidential) await this.assertUnlocked(caller);
    const patch: Record<string, unknown> = { updated_at: new Date() };
    if (input.title !== undefined) {
      const title = text(input.title, "Title", 150);
      if (!title) throw new Error("Title is required");
      patch.title = title;
    }
    if (input.secret !== undefined) {
      const secret = text(input.secret, "Password / secret", 5000);
      if (!secret) throw new Error("Password / secret is required");
      patch.secret_enc = encryptSecret(secret);
    }
    if (input.url !== undefined) patch.url = text(input.url, "URL", 500) || null;
    if (input.username !== undefined) patch.username_enc = encryptOptional(text(input.username, "Username", 500));
    if (input.notes !== undefined) patch.notes_enc = encryptOptional(text(input.notes, "Notes", 5000));
    if (input.project_id !== undefined) patch.project_id = await this.projectId(caller, input.project_id);
    if (input.is_confidential !== undefined) patch.is_confidential = input.is_confidential === true;
    await row.update(patch);
    return { id: row.id };
  }

  public async remove(caller: Caller, id: unknown) {
    const row = await this.findOwned(caller, id);
    if (row.is_confidential) await this.assertUnlocked(caller);
    await row.destroy();
    return { id: row.id };
  }

  public async sendCode(caller: Caller) {
    const sid = this.requireSid(caller);
    const wait = sendLimiter.check(caller.id);
    if (wait !== null) {
      throw new Error(`Too many codes requested. Try again in ${Math.ceil(wait / 60)} minute${wait > 60 ? "s" : ""}`);
    }
    const user = await User.findByPk(caller.id, { attributes: ["email", "fullName"] });
    if (!user?.email) throw new Error("No email address on your account");

    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    const fields = {
      code_hash: hashCode(sid, code),
      code_expires_at: new Date(Date.now() + CODE_TTL_MS),
      attempts: 0,
    };
    const existing = await CredentialVerification.findOne({ where: { session_id: sid, user_id: caller.id } });
    if (existing) await existing.update(fields);
    else await CredentialVerification.create({ session_id: sid, user_id: caller.id, ...fields });

    await sendVaultCodeEmail(user.email, user.fullName, code, CODE_TTL_MS / 60000);
    return { email: user.email, expiresInMinutes: CODE_TTL_MS / 60000 };
  }

  public async verifyCode(caller: Caller, code: unknown) {
    const sid = this.requireSid(caller);
    const row = await CredentialVerification.findOne({ where: { session_id: sid, user_id: caller.id } });
    if (!row?.code_hash || !row.code_expires_at) throw new Error("Request a new code first");
    if (row.code_expires_at.getTime() <= Date.now()) {
      await row.update({ code_hash: null, code_expires_at: null });
      throw new Error("That code has expired. Request a new one");
    }
    if (row.attempts >= MAX_ATTEMPTS) {
      await row.update({ code_hash: null, code_expires_at: null });
      throw new Error("Too many wrong codes. Request a new one");
    }
    const given = typeof code === "string" ? code.trim() : "";
    if (!/^\d{6}$/.test(given) || !sameHash(hashCode(sid, given), row.code_hash)) {
      await row.update({ attempts: row.attempts + 1 });
      throw new Error("Incorrect code");
    }
    const unlockedUntil = new Date(Date.now() + UNLOCK_MS);
    await row.update({ code_hash: null, code_expires_at: null, attempts: 0, unlocked_until: unlockedUntil });
    sendLimiter.forget(caller.id);
    return { unlockedUntil };
  }

  public async lock(caller: Caller) {
    if (caller.sid) {
      await CredentialVerification.update(
        { unlocked_until: null },
        { where: { session_id: caller.sid, user_id: caller.id } }
      );
    }
    return { unlockedUntil: null };
  }
}
