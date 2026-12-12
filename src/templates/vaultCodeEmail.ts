interface VaultCodeEmailParams {
  fullName: string;
  code: string;
  validMinutes: number;
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

export function vaultCodeEmailTemplate(params: VaultCodeEmailParams): string {
  const { code, validMinutes } = params;
  const fullName = escapeHtml(params.fullName || "there");
  const year = new Date().getFullYear();

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:0;background-color:#e8ecf1;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#e8ecf1;padding:20px 0;">
    <tr>
      <td align="center" style="padding:0 12px;">
        <table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background-color:#ffffff;border-radius:12px;">
          <tr>
            <td style="padding:18px 32px;border-bottom:1px solid #e5e7eb;">
              <img src="cid:rhythmrx-icon" alt="RX" style="height:28px;vertical-align:middle;margin-right:10px;" />
              <span style="font-size:16px;font-weight:800;color:#1a202c;letter-spacing:1.5px;vertical-align:middle;">RHYTHMRX</span>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <p style="margin:0 0 8px;font-size:11px;font-weight:700;color:#a855f7;text-transform:uppercase;letter-spacing:2px;">Credentials vault</p>
              <p style="margin:0 0 16px;font-size:15px;color:#1a202c;">Hi ${fullName},</p>
              <p style="margin:0 0 20px;font-size:14px;color:#4a5568;line-height:1.6;">
                Use this code to unlock your confidential credentials. It works once and expires in ${validMinutes} minutes.
              </p>
              <p style="margin:0 0 24px;text-align:center;">
                <span style="display:inline-block;padding:14px 28px;font-size:30px;font-weight:800;letter-spacing:10px;color:#7c3aed;background-color:#f5f3ff;border:1px solid #ddd6fe;border-radius:10px;">${code}</span>
              </p>
              <p style="margin:0;font-size:12px;color:#718096;line-height:1.6;">
                If you didn't ask for this code, someone may be signed in as you. Change your password and tell your administrator.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 32px;border-top:1px solid #e5e7eb;font-size:11px;color:#a0aec0;">
              &copy; ${year} RhythmRX. Never share this code with anyone.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
