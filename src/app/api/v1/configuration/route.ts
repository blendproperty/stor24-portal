import { authErrorResponse, requirePermission } from "@/lib/auth-guards";
import { sameOrigin } from "@/lib/request-security";
import { z } from "zod";
import { currentRoleAccess } from "@/lib/current-role-access";
import { db } from "@/lib/db";
import { requireFacility } from "@/lib/scope";
import { chargeDefinitionSchema, configurationSchema, discountPlanSchema, integrationSchema } from "@/lib/validators";

const invoiceBankingSchema = z.object({
  bankName: z.string().trim().min(1).max(100),
  accountName: z.string().trim().min(1).max(140),
  accountNumber: z.string().trim().regex(/^\d{5,20}$/),
  branchCode: z.string().trim().regex(/^\d{6}$/),
  swift: z.string().trim().toUpperCase().regex(/^(?:[A-Z0-9]{8}(?:[A-Z0-9]{3})?)?$/),
}).strict();

const invoiceIssuerSchema = z.object({
  companyName: z.string().trim().min(1).max(140),
  registrationNumber: z.string().trim().min(1).max(40),
  vatNumber: z.string().trim().regex(/^\d{10}$/).or(z.literal("")),
  addressLines: z.array(z.string().trim().min(1).max(140)).min(1).max(4),
}).strict();

export async function GET() {
  try {
    const { organisationId, allowedFacilityIds } = await requirePermission("configuration.view");
    const facilityScope = allowedFacilityIds ? { in: allowedFacilityIds } : undefined;
    const [profiles, integrations, charges, discounts, facilities, roles, users] = await Promise.all([
      db.configurationProfile.findMany({ where: { organisationId, domain: { notIn: ["WHATCHIMP_SOCIAL_INTAKE", "WHATCHIMP_SOCIAL_SESSION", "WHATCHIMP_SOCIAL_NOTICE", "WHATCHIMP_ENQUIRY_NOTICE", "STAFF_PRICE_APPROVAL_WHATSAPP", "NETCASH_PROVIDER_REFUND", "NETCASH_DEBICHECK_BANK_CONSENT", "COLLECTION_SCHEDULE_PLAN", "COLLECTION_SCHEDULE_RUN", "ARREARS_ACCESS_REVIEW_SCHEDULE", "ARREARS_ACCESS_REVIEW_CURSOR", "STAFF_EVENT_EMAIL_POLICY", "STAFF_EVENT_EMAIL_OUTBOX", "ADVERTISING_CONNECTION","OPERATIONS_ALERTS", "OCCUPANCY_RENT_SCHEDULE", "LEAD_SLA", "LEAD_SLA_ESCALATION", "LEAD_ASSIGNMENT_NOTICE", "MRI_JOURNAL_MAPPING", "MRI_SANDBOX_JOURNAL_MAPPING", "MRI_SANDBOX_BATCH", "MRI_SANDBOX_SOURCE", "COLLECTION_EMAIL_NOTICE", "COLLECTION_PHONE_NOTICE", "MONTHLY_BILLING", "MONTHLY_BILLING_VERSION", "NETCASH_PAYMENT_EVIDENCE", "CARD_AUTOPAY_REQUEST", "CARD_AUTOPAY_REQUEST_HISTORY", "CARD_AUTOPAY_SUBSCRIPTION", "CARD_AUTOPAY_EVENT", "CARD_AUTOPAY_PROVIDER_ACTION", "NETCASH_PAYMENT_REQUEST", "NETCASH_DEBICHECK_TEMPLATE", "NETCASH_DEBICHECK_REQUEST", "NETCASH_DEBICHECK_ATTEMPT", "NETCASH_DEBICHECK_STATUS_OBSERVATION"] }, ...(facilityScope ? { OR: [{ facilityId: null }, { facilityId: facilityScope }] } : {}) }, orderBy: [{ domain: "asc" }, { name: "asc" }] }),
      db.integrationConnection.findMany({ where: { organisationId, ...(facilityScope ? { OR: [{ facilityId: null }, { facilityId: facilityScope }] } : {}) }, orderBy: [{ category: "asc" }, { provider: "asc" }] }),
      db.chargeDefinition.findMany({ where: { organisationId }, orderBy: { name: "asc" } }),
      db.discountPlan.findMany({ where: { organisationId }, orderBy: { name: "asc" } }),
      db.facility.findMany({ where: { organisationId, ...(facilityScope ? { id: facilityScope } : {}) }, orderBy: { name: "asc" } }),
      db.role.findMany({ where: { organisationId }, orderBy: { name: "asc" } }),
      db.user.findMany({ where: { organisationId, ...(allowedFacilityIds ? { roleAssignments: { some: { facilityId: facilityScope } } } : {}) }, select: { id: true, name: true, email: true, active: true }, orderBy: { name: "asc" } }),
    ]);
    const safeIntegrations = integrations.map((integration) => ({ ...integration, config: {} }));
    return Response.json({ data: { profiles, integrations: safeIntegrations, charges, discounts, facilities, roles, users } });
  } catch (error) { return authErrorResponse(error); }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json() as { kind?: string; payload?: unknown };
    const { organisationId, user, allowedFacilityIds } = await requirePermission("configuration.manage");
    const facilityId = body.payload && typeof body.payload === "object" && "facilityId" in body.payload ? body.payload.facilityId : null;
    if (["profile", "integration", "charge", "discount"].includes(body.kind ?? "") && allowedFacilityIds !== null && (!facilityId || ["charge", "discount"].includes(body.kind!))) throw new Error("FORBIDDEN");
    if (body.kind === "profile") {
      if (body.payload && typeof body.payload === 'object' && 'domain' in body.payload && ['WHATCHIMP_SOCIAL_INTAKE','WHATCHIMP_SOCIAL_SESSION','WHATCHIMP_SOCIAL_NOTICE','WHATCHIMP_ENQUIRY_NOTICE','STAFF_PRICE_APPROVAL_WHATSAPP','NETCASH_PROVIDER_REFUND','NETCASH_DEBICHECK_BANK_CONSENT','COLLECTION_SCHEDULE_PLAN','COLLECTION_SCHEDULE_RUN','ARREARS_ACCESS_REVIEW_SCHEDULE','ARREARS_ACCESS_REVIEW_CURSOR','STAFF_EVENT_EMAIL_POLICY','STAFF_EVENT_EMAIL_OUTBOX','ADVERTISING_CONNECTION','OPERATIONS_ALERTS','OCCUPANCY_RENT_SCHEDULE','LEAD_SLA','LEAD_SLA_ESCALATION','LEAD_ASSIGNMENT_NOTICE','MRI_JOURNAL_MAPPING','MRI_SANDBOX_JOURNAL_MAPPING','MRI_SANDBOX_BATCH','MRI_SANDBOX_SOURCE','COLLECTION_EMAIL_NOTICE','COLLECTION_PHONE_NOTICE','MONTHLY_BILLING','MONTHLY_BILLING_VERSION','NETCASH_PAYMENT_EVIDENCE','CARD_AUTOPAY_REQUEST','CARD_AUTOPAY_REQUEST_HISTORY','CARD_AUTOPAY_SUBSCRIPTION','CARD_AUTOPAY_EVENT','CARD_AUTOPAY_PROVIDER_ACTION','NETCASH_PAYMENT_REQUEST','NETCASH_DEBICHECK_TEMPLATE','NETCASH_DEBICHECK_REQUEST','NETCASH_DEBICHECK_ATTEMPT','NETCASH_DEBICHECK_STATUS_OBSERVATION'].includes(String(body.payload.domain))) return Response.json({ error: { code: "DEDICATED_CONFIGURATION_REQUIRED", message: "Use the dedicated owner workflow for this configuration." } }, { status: 400 });
      const input = configurationSchema.parse(body.payload);
      const invoiceBanking = input.domain === "BANKING_ACCOUNTING";
      if (invoiceBanking) {
        if (!sameOrigin(request) || !currentRoleAccess(user.roleAssignments).owner) throw new Error("FORBIDDEN");
        if (!input.facilityId || input.name !== "Default" || input.status !== "READY") return Response.json({ error: { message: "Select the store and save its approved invoice banking profile." } }, { status: 422 });
        const parsedBanking = invoiceBankingSchema.safeParse(input.config?.banking);
        if (!parsedBanking.success) return Response.json({ error: { message: "Check the account holder, bank, account number, six-digit branch code and optional SWIFT code." } }, { status: 422 });
        const parsedIssuer = invoiceIssuerSchema.safeParse(input.config.issuer);
        if (!parsedIssuer.success) return Response.json({ error: { message: "Enter the verified invoice issuer, registration number, address and VAT number where applicable." } }, { status: 422 });
        input.config = { banking: parsedBanking.data, issuer: parsedIssuer.data };
      }
      if (input.facilityId) await requireFacility({ organisationId, facilityIds: allowedFacilityIds ?? [], unrestrictedFacilities: allowedFacilityIds === null }, input.facilityId);
      const profile = await db.$transaction(async tx => {
        const existing = await tx.configurationProfile.findFirst({ where: { organisationId, facilityId: input.facilityId ?? null, domain: input.domain, name: input.name } });
        const profile = existing
          ? await tx.configurationProfile.update({ where: { id: existing.id }, data: { status: input.status, config: input.config } })
          : await tx.configurationProfile.create({ data: { organisationId, ...input } });
        await tx.auditEvent.create({ data: { organisationId, actorId: user.id, action: "configuration.upsert", entityType: "configurationProfile", entityId: profile.id, after: invoiceBanking ? { facilityId: profile.facilityId, domain: profile.domain, status: profile.status } : profile } });
        return profile;
      });
      return Response.json({ data: profile });
    }
    if (body.kind === "integration") {
      const input = integrationSchema.parse(body.payload);
      if (input.category === "PAYMENTS" && input.provider === "NETCASH") return Response.json({ error: { code: "DEDICATED_CONFIGURATION_REQUIRED", message: "Configure Netcash from the secure Netcash integration page." } }, { status: 400 });
      if (input.category === "ACCOUNTING" && ["MRI", "MRI_SANDBOX"].includes(input.provider)) return Response.json({ error: { code: "DEDICATED_CONFIGURATION_REQUIRED", message: "Use MRI accounting or sandbox testing for this connection." } }, { status: 400 });
      if (input.category === "ACCESS_CONTROL" && input.provider === "HIKCENTRAL") return Response.json({ error: { code: "DEDICATED_CONFIGURATION_REQUIRED", message: "Configure Hikvision from the secure Hikvision integration page." } }, { status: 400 });
      if (input.facilityId) await requireFacility({ organisationId, facilityIds: allowedFacilityIds ?? [], unrestrictedFacilities: allowedFacilityIds === null }, input.facilityId);
      const connection = await db.$transaction(async tx => {
        const existing = await tx.integrationConnection.findFirst({ where: { organisationId, facilityId: input.facilityId ?? null, category: input.category, provider: input.provider } });
        const connection = existing
          ? await tx.integrationConnection.update({ where: { id: existing.id }, data: { status: input.status, config: input.config } })
          : await tx.integrationConnection.create({ data: { organisationId, ...input } });
        await tx.auditEvent.create({ data: { organisationId, actorId: user.id, action: "integration.configure", entityType: "integrationConnection", entityId: connection.id, after: connection } });
        return connection;
      });
      return Response.json({ data: connection });
    }
    if (body.kind === "charge") {
      const input = chargeDefinitionSchema.parse(body.payload);
      const charge = await db.$transaction(async tx => {
        const charge = await tx.chargeDefinition.upsert({ where: { organisationId_code: { organisationId, code: input.code } }, update: input, create: { organisationId, ...input } });
        await tx.auditEvent.create({ data: { organisationId, actorId: user.id, action: "charge.upsert", entityType: "chargeDefinition", entityId: charge.id, after: JSON.parse(JSON.stringify(charge)) } });
        return charge;
      });
      return Response.json({ data: charge });
    }
    if (body.kind === "discount") {
      const input = discountPlanSchema.parse(body.payload);
      const dates = { startsAt: input.startsAt ? new Date(input.startsAt) : null, endsAt: input.endsAt ? new Date(input.endsAt) : null };
      const discount = await db.$transaction(async tx => {
        const discount = await tx.discountPlan.upsert({ where: { organisationId_code: { organisationId, code: input.code } }, update: { ...input, ...dates }, create: { organisationId, ...input, ...dates } });
        await tx.auditEvent.create({ data: { organisationId, actorId: user.id, action: "discount.upsert", entityType: "discountPlan", entityId: discount.id, after: JSON.parse(JSON.stringify(discount)) } });
        return discount;
      });
      return Response.json({ data: discount });
    }
    return Response.json({ error: { code: "UNKNOWN_CONFIGURATION", message: "Unsupported configuration type." } }, { status: 400 });
  } catch (error) {
    if (error instanceof Error && error.message === "FACILITY_FORBIDDEN") return authErrorResponse(new Error("FORBIDDEN"));
    return authErrorResponse(error);
  }
}
