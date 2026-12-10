import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authErrorResponse, requireOwner } from "@/lib/auth-guards";
import { db } from "@/lib/db";
import { emailProvider } from "@/lib/email";
import { normalizeTwilioRecipient, TwilioWhatsAppProvider } from "@/lib/integrations/twilio-provider";
import { privacyHash, rateLimit, sameOrigin } from "@/lib/request-security";
import { tenantPrivateHeaders } from "@/lib/tenant-portal-response";
import { tenantWelcomeMessage } from "@/lib/tenant-welcome-email";
import { WHATSAPP_TEMPLATE_ENV } from "@/lib/whatsapp";

const requestSchema = z.object({ mobileEnding: z.string().regex(/^\d{4}$/), consent: z.literal(true) }).strict();

function problem(message: string, status: number) {
  return Response.json({ error: { message } }, { status, headers: tenantPrivateHeaders });
}

export async function POST(request: Request) {
  try {
    const { user } = await requireOwner();
    if (!sameOrigin(request)) return problem("Request rejected.", 403);
    const parsed = requestSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return problem("Confirm your mobile number and WhatsApp consent for this test.", 422);

    const organisationId = user.organisationId;
    const email = user.email.trim().toLowerCase();
    const contacts = await db.customer.findMany({
      where: { organisationId, email: { equals: email, mode: "insensitive" }, phone: { not: null } },
      select: { phone: true, communicationConsent: true },
    });
    const recipients = new Set(contacts.flatMap(({ phone }) => {
      const number = phone ? normalizeTwilioRecipient(phone) : null;
      return number ? [number] : [];
    }));
    const [phone] = recipients;
    if (recipients.size !== 1 || !phone.endsWith(parsed.data.mobileEnding)) {
      return problem("A unique saved mobile matching your account and the four digits could not be confirmed.", 409);
    }
    if (contacts.some(({ communicationConsent: consent }) =>
      consent && typeof consent === "object" && !Array.isArray(consent) && consent.optedOutAt)) {
      return problem("A prior WhatsApp opt-out is recorded for your contact. Review it before testing.", 409);
    }

    const contentSid = process.env[WHATSAPP_TEMPLATE_ENV.TENANT_PORTAL_INVITATION] ?? "";
    if (!/^HX[0-9a-f]{32}$/i.test(contentSid) || !process.env.TWILIO_ACCOUNT_SID ||
      !process.env.TWILIO_AUTH_TOKEN || !process.env.TWILIO_WHATSAPP_FROM) {
      return problem("The approved My STOR24 WhatsApp template or sender is unavailable.", 409);
    }
    const organisation = await db.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { slug: true } });
    const message = tenantWelcomeMessage(user.name.trim().split(/\s+/)[0] || null, organisation.slug, email, true);
    if (await rateLimit(`owner-mystor-test:${user.id}`, 1, 15 * 60 * 1000)) {
      return problem("A test was already attempted. Check Communications before sending again.", 429);
    }

    const testId = randomUUID();
    const [emailLog, whatsappLog] = await db.$transaction([
      db.communicationLog.create({ data: {
        organisationId, channel: "EMAIL", provider: "email", recipientHash: privacyHash(email),
        messageType: "TENANT_PORTAL_INVITATION_TEST", idempotencyKey: `owner-mystor-test:${testId}:email`,
      } }),
      db.communicationLog.create({ data: {
        organisationId, channel: "WHATSAPP", provider: "twilio", recipientHash: privacyHash(`owner-mystor-test:${phone}`),
        messageType: "TENANT_PORTAL_INVITATION_TEST", idempotencyKey: `owner-mystor-test:${testId}:whatsapp`,
      } }),
      db.auditEvent.create({ data: {
        organisationId, actorId: user.id, entityType: "CommunicationTest", entityId: testId,
        action: "communication.tenant_portal_invitation_test_requested", after: { whatsappConsent: true },
      } }),
    ]);

    const [emailResult, whatsappResult] = await Promise.allSettled([
      emailProvider().send({ ...message, dlp: { organisationId, actorId: user.id, resourceId: testId, approvedRecipient: email } }),
      new TwilioWhatsAppProvider().sendTemplate(phone, contentSid, {}, { organisationId, idempotencyKey: whatsappLog.idempotencyKey }),
    ]);
    const emailAccepted = emailResult.status === "fulfilled";
    const providerRef = whatsappResult.status === "fulfilled" && whatsappResult.value.ok ? (whatsappResult.value.providerReference ?? null) : null;
    const now = new Date();
    await db.$transaction([
      db.communicationLog.update({ where: { id: emailLog.id }, data: {
        status: emailAccepted ? "SUCCEEDED" : "FAILED", sentAt: emailAccepted ? now : null,
        failedAt: emailAccepted ? null : now, failureCode: emailAccepted ? null : "DELIVERY_REVIEW_REQUIRED",
      } }),
      db.communicationLog.update({ where: { id: whatsappLog.id }, data: {
        providerRef, status: providerRef ? "PROCESSING" : "FAILED", sentAt: providerRef ? now : null,
        failedAt: providerRef ? null : now, failureCode: providerRef ? null : "DELIVERY_REVIEW_REQUIRED",
      } }),
    ]);
    return Response.json({ data: { emailAccepted, whatsappAccepted: Boolean(providerRef) } }, { headers: tenantPrivateHeaders });
  } catch (error) {
    return authErrorResponse(error);
  }
}
