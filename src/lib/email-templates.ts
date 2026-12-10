export function escapeEmailHtml(value: string) { return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]!); }

export function stor24AccessPhotoEmail(uploadUrl: URL): { subject: string; text: string; html: string } {
  const heading = "Set up facial entry at your STOR24 store";
  const purpose = "Your STOR24 store uses facial recognition to identify you at the entrance. Your photo helps our team match you to your storage account and set up facial entry for your visits.";
  const action = "Upload my access photo";
  const steps = [
    ["Open the link", "Use a phone or computer with a camera and allow camera access."],
    ["Take and submit your photo", "Take a clear photo of your face. Review it and read the privacy notice before you consent and submit."],
    ["Staff review your photo", "Our team checks the photo before activating facial entry."],
  ];
  const expiry = "Your private link works for 24 hours or until you submit one photo. Keep it to yourself.";
  const help = "Need a new link, help taking a photo or another way to access your unit? Contact your STOR24 store.";
  const logo = escapeEmailHtml(new URL("/brand/stor24-logo-official-email-20260909.png", uploadUrl).href);
  const href = escapeEmailHtml(uploadUrl.href);
  const textSteps = steps.map(([title, detail], index) => `${index + 1}. ${title}. ${detail}`).join("\n\n");
  const htmlSteps = steps.map(([title, detail], index) => `
    <tr>
      <td width="39" valign="top" style="padding:2px 0 10px;"><span style="display:inline-block;width:28px;height:28px;line-height:28px;text-align:center;border-radius:50%;background:#eaf2ed;color:#143b34;font-size:14px;font-weight:bold;">${index + 1}</span></td>
      <td valign="top" style="padding:2px 0 10px;font-size:14px;line-height:1.4;color:#344942;"><strong style="color:#102c25;">${title}</strong><br>${detail}</td>
    </tr>`).join("");

  return {
    subject: "Your STOR24 access photo request",
    text: `${heading}\n\n${purpose}\n\n${action}: ${uploadUrl.href}\n\nWhat happens next\n\n${textSteps}\n\nPrivate, single-use link\n${expiry}\n\n${help}`,
    html: `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f3f1e8;color:#0d211b;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3f1e8;">
    <tr><td align="center" style="padding:24px 12px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;border-radius:18px;overflow:hidden;background:#fff;text-align:left;">
        <tr><td style="padding:22px 28px 20px;border-top:6px solid #ff5a0a;">
          <img src="${logo}" width="152" alt="STOR24" style="display:block;max-width:100%;height:auto;">
        </td></tr>
        <tr><td bgcolor="#143b34" style="background:#143b34;color:#fff;padding:27px 28px 28px;">
          <h1 style="font-size:33px;line-height:1.1;margin:0 0 12px;letter-spacing:-0.8px;">Set up facial entry<br>at your STOR24 store</h1>
          <p style="font-size:16px;line-height:1.48;margin:0 0 19px;color:#f3f8f6;">${purpose}</p>
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td bgcolor="#ff6b22" style="border-radius:8px;mso-padding-alt:13px 19px;">
              <a href="${href}" style="display:inline-block;background:#ff6b22;color:#131a15;border:1px solid #ff6b22;border-radius:8px;padding:13px 19px;font-size:16px;line-height:22px;font-weight:bold;text-decoration:none;mso-padding-alt:0;">${action}</a>
            </td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:24px 28px 22px;">
          <h2 style="margin:0 0 13px;font-size:20px;">What happens next</h2>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${htmlSteps}</table>
          <p style="background:#fff1e8;border-left:4px solid #ff5a0a;border-radius:5px;padding:11px 13px;margin:4px 0 14px;font-size:14px;line-height:1.4;"><strong>Private, single-use link</strong><br>${expiry}</p>
          <p style="font-size:14px;line-height:1.42;margin:0;color:#344942;">${help}</p>
        </td></tr>
        <tr><td style="border-top:1px solid #dce6df;padding:13px 28px;color:#50645a;font-size:12px;">STOR24 · Space for life in motion.</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
  };
}

