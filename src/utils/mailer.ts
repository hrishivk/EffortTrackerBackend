import nodemailer, { Transporter } from "nodemailer";
import path from "path";
import { welcomeEmailTemplate } from "../templates/welcomeEmail";
import { vaultCodeEmailTemplate } from "../templates/vaultCodeEmail";

let transporter: Transporter;

function getTransporter(): Transporter {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS,
      },
    });
  }
  return transporter;
}

const ASSETS_DIR = path.join(__dirname, "..", "assets");

export async function sendWelcomeEmail(
  toEmail: string,
  fullName: string,
  password: string
): Promise<void> {
  const loginUrl = process.env.FRONTEND_URL || "http://localhost:3000";

  const html = welcomeEmailTemplate({
    fullName,
    email: toEmail,
    password,
    loginUrl,
  });

  await getTransporter().sendMail({
    from: `"Effort Tracker - RhythmRX" <${process.env.EMAIL_USER}>`,
    to: toEmail,
    subject: `Welcome to Effort Tracker, ${fullName}!`,
    html,
    attachments: [
      {
        filename: "rhythmrx-icon.png",
        path: path.join(ASSETS_DIR, "logo2.png.png"),
        cid: "rhythmrx-icon",
      },
    ],
  });
}

// The code that unlocks confidential credentials in the vault.
export async function sendVaultCodeEmail(
  toEmail: string,
  fullName: string,
  code: string,
  validMinutes: number
): Promise<void> {
  const html = vaultCodeEmailTemplate({ fullName, code, validMinutes });

  await getTransporter().sendMail({
    from: `"Effort Tracker - RhythmRX" <${process.env.EMAIL_USER}>`,
    to: toEmail,
    subject: `${code} is your credentials verification code`,
    html,
    attachments: [
      {
        filename: "rhythmrx-icon.png",
        path: path.join(ASSETS_DIR, "logo2.png.png"),
        cid: "rhythmrx-icon",
      },
    ],
  });
}
