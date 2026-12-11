import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { historyEvidence } from "@/lib/customer-history-message-policy";
import { privacyHash } from "@/lib/request-security";
import { invitedTenancy, tenantWelcomeFacility, type TenantWelcomeSource } from "@/lib/tenant-welcome-source";
import { emailProvider, escapeEmailHtml, type EmailMessage } from "@/lib/email";

export function tenantWelcomeMessage(firstName: string | null, organisation: string, to: string, staffInvite = false): EmailMessage {
  if (!process.env.APP_URL) throw new Error("PORTAL_URL_UNCONFIGURED");
  const link = new URL("/my", process.env.APP_URL);
  if (process.env.NODE_ENV === "production" && link.protocol !== "https:") throw new Error("PORTAL_URL_UNCONFIGURED");
  link.searchParams.set("organisation", organisation);
  const moveInLink = new URL(link);
  moveInLink.searchParams.set("step", "access-photo");
  const safe = escapeEmailHtml;
  const greeting = firstName ? `Hi ${firstName},` : "Hello,";
  const purpose = "My STOR24 is your secure online portal for your storage account. Use it to check your balance and find your rental paperwork whenever you need it.";
  const items = [
    ["Your storage account", "See your unit, account balance and recent activity."],
    ["Your rental documents", "Download signed lease agreements, issued invoices and available payment receipts."],
    ["Your statements", "View or download a statement for your storage account."],
  ];
  const steps = "Open My STOR24, enter your registered email address and use the six-digit code we email you. No password to remember. Your code expires in 10 minutes. Keep it private.";
  const moveIn = "Select your unit in My STOR24. Once your agreement and payment are verified and photo collection is open, submit your access photograph for staff review. Staff check your identity and confirm key handover before access can be activated.";
  return {
    to,
    subject: "My STOR24 | Your storage account online",
    text: `${greeting}\n\n${purpose}\n\nOpen My STOR24: ${link}\n\n${items.map(([title, detail]) => `${title}. ${detail}`).join("\n\n")}\n\nDocuments appear as they become available.\n\nHow to sign in\n${steps}${staffInvite ? "" : `\n\nPrepare for move-in: ${moveInLink}\n${moveIn}\n\nThis welcome email does not confirm payment, a completed mandate or move-in/access approval.`}\n\nNeed help? Contact your STOR24 store at https://stor24.co.za/contact\n\nSTOR24`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f3f1e8;color:#0d211b;font-family:Arial,Helvetica,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;">Check your storage balance, rental documents and statements online.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:18px;overflow:hidden;text-align:left;">
<tr><td style="padding:22px 28px 20px;border-top:6px solid #ff5a0a;"><img src="${safe(link.origin)}/brand/stor24-logo-official-email-20260909.png" width="152" alt="STOR24" style="display:block;max-width:100%;height:auto;"></td></tr>
<tr><td bgcolor="#143b34" style="padding:26px 28px 28px;background:#143b34;color:#fff;">
<p style="font-size:14px;font-weight:bold;margin:0 0 8px;">MY STOR24</p>
<h1 style="font-size:32px;line-height:1.12;margin:0 0 14px;">Your storage account online</h1>
<p style="font-size:16px;line-height:1.5;margin:0 0 18px;">${safe(greeting)} ${purpose}</p>
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#ff6b22" style="border-radius:8px;mso-padding-alt:13px 19px;"><a href="${safe(link.href)}" style="display:inline-block;background:#ff6b22;color:#131a15;border:1px solid #ff6b22;border-radius:8px;padding:13px 19px;font-size:16px;line-height:22px;font-weight:bold;text-decoration:none;mso-padding-alt:0;">Open My STOR24</a></td></tr></table>
</td></tr><tr><td style="padding:22px 28px;">
<h2 style="font-size:20px;margin:0 0 12px;">What you can find</h2>
${items.map(([title, detail]) => `<p style="background:#eff5f1;border-left:4px solid #143b34;padding:10px 12px;margin:0 0 8px;font-size:14px;line-height:1.4;"><strong>${title}</strong><br>${detail}</p>`).join("")}
<p style="font-size:13px;color:#50645a;margin:10px 0 18px;">Documents appear as they become available.</p>
<h2 style="font-size:20px;margin:0 0 8px;">How to sign in</h2>
<p style="font-size:14px;line-height:1.5;margin:0 0 14px;">${steps}</p>
${staffInvite ? "" : `<h2 style="font-size:20px;margin:16px 0 8px;">Prepare for move-in</h2><p style="font-size:14px;line-height:1.5;">${moveIn}</p><p><a href="${safe(moveInLink.href)}" style="color:#143b34;">Open the move-in steps</a></p><p style="font-size:13px;color:#50645a;">This welcome email does not confirm payment, a completed mandate or move-in/access approval.</p>`}
<p style="font-size:14px;line-height:1.5;margin:0;">Need help? <a href="https://stor24.co.za/contact" style="color:#143b34;">Contact your STOR24 store</a>.</p>
</td></tr><tr><td style="border-top:1px solid #dce6df;padding:13px 28px;color:#50645a;font-size:12px;">STOR24 · Space for life in motion.</td></tr>
</table></td></tr></table></body></html>`,
  };
}

/** Called only for a specific lifecycle event or explicit staff send. Never bulk-backfills existing customers. */
export async function sendTenantWelcome(customerId: string, organisationId: string, options: { source: TenantWelcomeSource; resend?: boolean; actorId?: string; staffInviteEmail?: string }, database = db, send = (message: EmailMessage) => emailProvider().send(message)) {
  const attempt = await database.$transaction(async tx => {
    const invitation = options.staffInviteEmail;
    if (invitation && (!options.actorId || options.source.kind !== "ACCOUNT")) throw new Error("WELCOME_SOURCE_REVIEW");
    const eligibility = invitation ? {
      email: { equals: invitation, mode: "insensitive" as const },
      tenancies: { some: { ...invitedTenancy, accountId: options.source.id, facilityId: options.source.facilityId } },
    } : { emailVerifiedAt: { not: null }, OR: [{ accounts: { some: {} } }, { reservations: { some: { publicLease: { status: "SIGNED" as const } } } }] };
    const customer = await tx.customer.findFirst({
      where: { id: customerId, organisationId, ...eligibility },
      select: { firstName: true, email: true, organisation: { select: { slug: true } } },
    });
    if (!customer?.email) return { state: "ineligible" as const };
    const facilityId = await tenantWelcomeFacility(tx, organisationId, customerId, options.source);
    const email = customer.email.trim().toLowerCase();
    const id = createHash("sha256").update(`${organisationId}\0${email}`).digest("hex");
    // PostgreSQL INSERT ... ON CONFLICT DO NOTHING also handles concurrent
    // first attempts; an empty-update ORM upsert can race its SELECT/INSERT.
    await tx.tenantPortalWelcome.createMany({ data: [{ id, organisationId, email }], skipDuplicates: true });
    // A cooldown limits explicit staff resends; time passing does not resolve
    // an unknown earlier lifecycle attempt. Successful org/email dedup remains.
    const claimed = await tx.tenantPortalWelcome.updateMany({ where: { id, organisationId, email, nextAttemptAt: { lte: new Date() }, ...(!options.resend ? { sentAt: null, attempts: 0, failed: false } : {}) }, data: { nextAttemptAt: new Date(Date.now() + 600000), attempts: { increment: 1 }, failed: false } });
    const welcome = await tx.tenantPortalWelcome.findUniqueOrThrow({ where: { id } });
    if (!claimed.count) return { state: !options.resend && !welcome.sentAt && welcome.attempts > 0 ? "delivery_review_required" as const : "already_sent_or_cooling_down" as const };
    const message = tenantWelcomeMessage(customer.firstName, customer.organisation.slug, email, Boolean(invitation));
    const evidence = historyEvidence(message);
    if (!evidence) throw new Error("WELCOME_HISTORY_REVIEW");
    const metadata = { source: "tenant_portal.welcome", sourceType: options.source.kind, sourceId: options.source.id, welcomeId: id, attempt: welcome.attempts, actorId: options.actorId ?? null, deliveryOutcome: "IN_PROGRESS", historyEvidence: evidence };
    const log = await tx.communicationLog.create({ data: { organisationId, customerId, facilityId, channel: "EMAIL", direction: "OUTBOUND", messageType: invitation ? "TENANT_PORTAL_INVITATION" : "TENANT_PORTAL_WELCOME", provider: "email", recipientHash: privacyHash(email), idempotencyKey: `tenant-welcome-history:${id}:${welcome.attempts}`, status: "PENDING", attempts: 1, nextRetryAt: null, metadata } });
    return { state: "ready" as const, id, facilityId, message, logId: log.id, metadata };
  });
  if (attempt.state !== "ready") return attempt.state;
  let accepted = false;
  try {
    await send({ ...attempt.message, dlp: { organisationId, facilityId: attempt.facilityId, actorId: options.actorId, resourceId: customerId, approvedRecipient: attempt.message.to } });
    accepted = true;
  } catch { /* Ambiguous transport outcomes require review, not an automatic retry. */ }
  try {
    await database.$transaction(async tx => {
      const at = new Date();
      await tx.tenantPortalWelcome.update({ where: { id: attempt.id }, data: accepted ? { sentAt: at, failed: false } : { failed: true } });
      await tx.auditEvent.create({ data: { organisationId, facilityId: attempt.facilityId, actorId: options.actorId, action: accepted ? "tenant_portal.welcome_sent" : "tenant_portal.welcome_delivery_failed", entityType: "Customer", entityId: customerId } });
      await tx.communicationLog.update({ where: { id: attempt.logId }, data: { status: accepted ? "SUCCEEDED" : "FAILED", sentAt: accepted ? at : null, failedAt: accepted ? null : at, failureCode: accepted ? null : "DELIVERY_REVIEW_REQUIRED", failureMessage: accepted ? null : "Delivery not confirmed. Review provider evidence before any explicit resend.", metadata: { ...attempt.metadata, deliveryOutcome: accepted ? "ACCEPTED" : "UNCERTAIN" } } });
    });
  } catch {
    throw new Error("WELCOME_DELIVERY_REVIEW_REQUIRED");
  }
  if (!accepted) throw new Error("WELCOME_DELIVERY_FAILED");
  return "sent" as const;
}

/** Email failure must not undo an already committed signature/account/verification. Staff can retry. */
export async function welcomeTenantWhenReady(customerId: string, organisationId: string, source: TenantWelcomeSource) {
  try { await sendTenantWelcome(customerId, organisationId, { source }); }
  catch { console.error("My STOR24 welcome delivery needs staff review."); }
}
