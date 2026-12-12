import crypto from "crypto";

// AES-256-GCM for the credentials vault. The key is CREDENTIALS_ENC_KEY: 32
// bytes as 64 hex characters (`openssl rand -hex 32`). It must stay the same
// for every server on a database - a different key cannot read what another
// one wrote - and losing it loses every saved secret.
//
// Stored as "v1:<iv>:<tag>:<ciphertext>", each base64, so a later key or
// algorithm can be told apart by its prefix.

const PREFIX = "v1";

const key = (): Buffer => {
  const hex = process.env.CREDENTIALS_ENC_KEY ?? "";
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error("Credentials vault is not configured");
  }
  return Buffer.from(hex, "hex");
};

export const encryptSecret = (plain: string): string => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString("base64"), tag.toString("base64"), data.toString("base64")].join(":");
};

export const decryptSecret = (stored: string): string => {
  const [prefix, iv, tag, data] = stored.split(":");
  if (prefix !== PREFIX || !iv || !tag || data === undefined) {
    throw new Error("Unreadable credential");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
};

// Optional fields: empty stays null rather than an encrypted empty string.
export const encryptOptional = (plain?: string | null): string | null =>
  plain ? encryptSecret(plain) : null;

export const decryptOptional = (stored?: string | null): string =>
  stored ? decryptSecret(stored) : "";
