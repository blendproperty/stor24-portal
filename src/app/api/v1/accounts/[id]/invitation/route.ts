import { z } from "zod";
import { authErrorResponse } from "@/lib/auth-guards";
import { db } from "@/lib/db";
import { normalizeTwilioRecipient } from "@/lib/integrations/twilio-provider";
import { rateLimit, sameOrigin } from "@/lib/request-security";
import { facilityWhere, requirePermissionScope } from "@/lib/scope";
import { tenantPrivateHeaders } from "@/lib/tenant-portal-response";
import { sendTenantWelcome } from "@/lib/tenant-welcome-email";
import { invitedTenancy } from "@/lib/tenant-welcome-source";
import { tenantInvitationWhatsAppBlock } from "@/lib/tenant-invitation-whatsapp";
import { sendWhatsAppTemplate } from "@/lib/whatsapp";

const schema = z.object({
  customerId: z.string().min(1).max(80),
  channel: z.enum(["email", "whatsapp", "both"]),
  email: z.email(),
  phone: z.string().max(40).nullable(),
  attemptId: z.uuid(),
}).strict();

function problem(message: string, status: number) {
  return Response.json({ error: { message } }, { status, headers: tenantPrivateHeaders });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!sameOrigin(request)) return problem("Request rejected.", 403);
    const operations = await requirePermissionScope("operations.view");
    const billing = await requirePermissionScope("billing.documents.send");
    const body = await request.text();
    if (body.length > 2048) return problem("Check the invitation details.", 422);
    const parsed = schema.safeParse(JSON.parse(body));
    if (!parsed.success) return problem("Check the invitation details.", 422);
    const { id } = await params;
    const { customerId, channel, email, phone, attemptId } = parsed.data;
    const sendEmail = channel !== "whatsapp";
    const sendWhatsApp = channel !== "email";
    const whatsappScope = sendWhatsApp ? await requirePermissionScope("operations.manage") : null;
    const tenancy = await db.tenancy.findFirst({
      where: {
        ...invitedTenancy, accountId: id, customerId, account: { customerId },
        customer: { organisationId: billing.organisationId, email: { not: null } },
        AND: [{ facility: facilityWhere(operations) }, { facility: facilityWhere(billing) },
          ...(whatsappScope ? [{ facility: facilityWhere(whatsappScope) }] : [])],
      },
      select: { facilityId: true, customer: { select: { email: true, phone: true, communicationConsent: true } } },
    });
    if (!tenancy) return problem("A current tenancy eligible for My STOR24 could not be found.", 404);
    const customer = tenancy.customer;
    const emailMatches = customer.email?.trim().toLowerCase() === email.trim().toLowerCase();
    const phoneMatches = customer.phone && phone && normalizeTwilioRecipient(customer.phone) === normalizeTwilioRecipient(phone);
    if (!emailMatches || (sendWhatsApp && !phoneMatches)) return problem("The saved contact details changed. Reload and review the tenant record.", 409);
    if (sendWhatsApp) {
      const block = tenantInvitationWhatsAppBlock(customer.phone, customer.communicationConsent);
      if (block) return problem(block, 409);
    }
    if (await rateLimit(`tenant-invitation:${billing.organisationId}:${billing.userId}`, 12, 60_000)) {
      return problem("Too many invitations. Wait a minute before trying again.", 429);
    }
    const outcomes: string[] = [];
    if (sendEmail) {
      try {
        const result = await sendTenantWelcome(customerId, billing.organisationId, {
          source: { kind: "ACCOUNT", id, facilityId: tenancy.facilityId }, resend: true,
          actorId: billing.userId, staffInviteEmail: email,
        });
        outcomes.push(result === "sent" ? "Email accepted for delivery." : result === "ineligible"
          ? "Email was not sent. The tenant or email is no longer eligible."
          : "Email was not sent. A recent attempt is still within its 10-minute cooldown.");
      } catch {
        outcomes.push("Email delivery could not be confirmed. Check Communications before sending again.");
      }
    }
    if (sendWhatsApp && customer.phone) {
      try {
        const result = await sendWhatsAppTemplate({
          organisationId: billing.organisationId, facilityId: tenancy.facilityId, customerId,
          recipient: customer.phone, consent: customer.communicationConsent,
          messageType: "TENANT_PORTAL_INVITATION", variables: {},
          idempotencyKey: `tenant-portal-invitation:${id}:${attemptId}`, allowWhenAutomationDisabled: true,
        });
        outcomes.push(result.ok ? "WhatsApp accepted for delivery." : "WhatsApp was not confirmed. Check Communications before sending again.");
      } catch {
        outcomes.push("WhatsApp delivery could not be confirmed. Check Communications before sending again.");
      }
    }
    return Response.json({ message: outcomes.join(" ") }, { headers: tenantPrivateHeaders });
  } catch (error) {
    if (error instanceof SyntaxError) return problem("Check the invitation details.", 422);
    return authErrorResponse(error);
  }
}
