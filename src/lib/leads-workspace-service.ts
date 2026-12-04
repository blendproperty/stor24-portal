import { eligibleLeadOwner, queueLeadAssignment } from './lead-assignment';
import { currentRoleAccess } from './current-role-access';
import { enquiryLocationInputSchema, recordEnquiryLocation, readEnquiryLocation } from "@/lib/enquiry-location";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { facilityWhere, type RequestScope } from "@/lib/scope";
import { savedLeadAttributionSchema } from "@/lib/lead-attribution";
import { z } from "zod";
import { marketProfileSchema } from './lead-market-profile';
import { leadFollowupWhere } from "./lead-followup-policy";
import { legacyHandedOverLeadIds } from "./handover-evidence";
import { midpointLeadSlug } from "./midpoint-lead-followup";

import { hasLeadLossReason } from "./lead-loss-reason";

export const leadUpdateSchema = z.object({
  enquiryLocation: enquiryLocationInputSchema.optional(),
  marketProfile: marketProfileSchema.optional(),
  updatedAt: z.iso.datetime(),
  stage: z.enum(["NEW", "CONTACTED", "QUALIFIED", "QUOTED", "VIEWING_BOOKED", "RESERVED", "WON", "LOST", "HANDOVER_REVIEW"]),
  lossReason: z.string().trim().max(500).nullable().optional(),
  nextActionAt: z.iso.datetime().nullable(),
  expectedMoveIn: z.iso.date().nullable().optional(),
  notes: z.string().trim().max(2000),
  assignedToId: z.string().min(1).max(100).nullable().optional(),
}).strict();
export const leadAssignmentSchema = z.object({
  updatedAt: z.iso.datetime(),
  assignedToId: z.string().min(1).max(100).nullable(),
}).strict();

export type LeadUpdate = z.infer<typeof leadUpdateSchema>;

export async function leadsWorkspace(scope: RequestScope, followupsDue = false) {
  const facilities = await db.facility.findMany({ where: facilityWhere(scope), select: { id: true, name: true, publicSlug: true, active: true }, orderBy: { name: "asc" } });
  const where = { facilityId: { in: facilities.map(f => f.id) }, ...(followupsDue ? leadFollowupWhere() : {}) };
  const [leads, count, staff] = await Promise.all([
    db.lead.findMany({ where, orderBy: { createdAt: "desc" }, take: 2000,
      include: { customer: { select: { id: true, firstName: true, lastName: true, companyName: true, email: true, phone: true } },
        facility: { select: { id: true, name: true } }, desiredUnitType: { select: { name: true } },
        assignedTo: { select: { id: true, name: true } },
        reservations: { select: { id: true, status: true, journey: true, viewingAt: true, quotedRate: true, convertedTenancyId: true, publicLease: { select: { id: true, status: true, signedAt: true, signedPdfSha256: true } }, convertedTenancy: { select: { status: true, accountId: true, documents: { where: { type: "LEASE_AGREEMENT" }, select: { id: true, status: true, signedAt: true } } } }, unit: { select: { number: true } } } } } }),
    db.lead.count({ where }),
    db.user.findMany({ where: { organisationId: scope.organisationId, active: true,
      roleAssignments: { some: { OR: [{ facilityId: null }, { facilityId: { in: facilities.map(f => f.id) } }] } } },
      select: { id: true, name: true, roleAssignments: { include: { role: true } } }, orderBy: { name: "asc" } }),
  ]);
  const evidence = leads.length ? await db.auditEvent.findMany({ where: { organisationId: scope.organisationId,
    entityType: "Lead", entityId: { in: leads.map(l => l.id) }, action: { in: ["public_lead.created", "lead.attribution.captured", "lead.market_profile.captured", "lead.source.corrected"] } },
    select: { entityId: true, action: true, after: true }, orderBy: { occurredAt: "asc" } }) : [];
  const midpointFacility = facilities.find(facility => facility.active && facility.publicSlug === midpointLeadSlug);
  const viewingLeadIds = leads.filter(lead => lead.facilityId === midpointFacility?.id &&
    lead.reservations.some(booking => booking.journey === "VIEWING" && booking.viewingAt)).map(lead => lead.id);
  const latestReviews = midpointFacility && viewingLeadIds.length ? await db.auditEvent.groupBy({
    by: ["entityId"],
    where: { organisationId: scope.organisationId, facilityId: midpointFacility.id, entityType: "Lead",
      entityId: { in: viewingLeadIds }, action: "lead.updated", actorId: { not: null } },
    _max: { occurredAt: true },
  }) : [];
  const lastReview = new Map(latestReviews.map(event => [event.entityId, event._max.occurredAt]));
  const tenancyIds = leads.flatMap(lead => lead.reservations.flatMap(r => r.convertedTenancyId ? [r.convertedTenancyId] : []));
  const handovers = tenancyIds.length ? await db.auditEvent.findMany({
    where: { organisationId: scope.organisationId, entityType: "Tenancy", entityId: { in: tenancyIds }, action: "tenancy.key_handover_confirmed" },
    select: { entityId: true, facilityId: true },
  }) : [];
  const handedOver = new Set(handovers.map(event => `${event.facilityId}:${event.entityId}`));
  const legacyWon=await legacyHandedOverLeadIds(scope,leads);
  const attribution = new Map(evidence.flatMap(event => {
    const after = event.after as { attribution?: unknown } | null;
    const parsed = savedLeadAttributionSchema.safeParse(after?.attribution);
    return parsed.success ? [[event.entityId, parsed.data] as const] : [];
  }));
  const originalSubmissionDates = new Map(evidence.flatMap(event => {
    if (event.action !== "lead.source.corrected") return [];
    const after = event.after as { source?: unknown; originalSubmissionDate?: unknown } | null;
    const parsed = z.iso.date().safeParse(after?.originalSubmissionDate);
    return after?.source === "Google Ads form" && parsed.success ? [[event.entityId, parsed.data] as const] : [];
  }));
  const marketProfiles=new Map(evidence.flatMap(event=>{const parsed=marketProfileSchema.safeParse((event.after as {marketProfile?:unknown}|null)?.marketProfile);return parsed.success?[[event.entityId,parsed.data] as const]:[];}));
  return { facilities, staff: staff.map(person => ({ id: person.id, name: person.name, facilityIds: facilities.filter(f => currentRoleAccess(person.roleAssignments, "leads.view", f.id).allowed && currentRoleAccess(person.roleAssignments, "leads.manage", f.id).allowed).map(f => f.id) })).filter(person => person.facilityIds.length), count,
    leads: leads.map(lead => ({ ...lead, lastStaffReviewAt: lastReview.get(lead.id) ?? null, originalSubmissionDate: originalSubmissionDates.get(lead.id) ?? null, enquiryLocation: readEnquiryLocation(lead.enquiryLocation), attribution: attribution.get(lead.id) ?? null,marketProfile:marketProfiles.get(lead.id)??null,
      stage: legacyWon.has(lead.id) || lead.reservations.some(r => r.status === "CONVERTED" && r.convertedTenancyId && handedOver.has(`${lead.facilityId}:${r.convertedTenancyId}`)) ? "WON" : lead.stage === "WON" ? "HANDOVER_REVIEW" : lead.stage,
      reservations: lead.reservations.map(r => ({ ...r, handedOver: Boolean(r.status === "CONVERTED" && r.convertedTenancyId && handedOver.has(`${lead.facilityId}:${r.convertedTenancyId}`)), quotedRate: Number(r.quotedRate) })) })) };
}

export async function assignLead(scope: RequestScope, id: string, input: z.infer<typeof leadAssignmentSchema>) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Lead" WHERE "id" = ${id} FOR UPDATE`;
    const lead = await tx.lead.findFirst({ where: { id, facility: facilityWhere(scope) } });
    if (!lead) throw new Error("NOT_FOUND");
    if (lead.updatedAt.toISOString() !== input.updatedAt) throw new Error("CONFLICT");
    if (input.assignedToId === lead.assignedToId) return { id };
    if (input.assignedToId && !await eligibleLeadOwner(tx, scope.organisationId, lead.facilityId, { id: input.assignedToId })) throw new Error("LEAD_ASSIGNEE_INELIGIBLE");
    await tx.lead.update({ where: { id }, data: { assignedToId: input.assignedToId } });
    await queueLeadAssignment(tx, scope.organisationId, lead.facilityId, id, input.assignedToId);
    await tx.auditEvent.create({ data: { organisationId: scope.organisationId, facilityId: lead.facilityId, actorId: scope.userId,
      action: "lead.assigned", entityType: "Lead", entityId: id,
      before: { assignedToId: lead.assignedToId }, after: { assignedToId: input.assignedToId },
    } });
    return { id };
  });
}

export async function updateLead(scope: RequestScope, id: string, input: LeadUpdate) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Lead" WHERE "id" = ${id} FOR UPDATE`;
    const lead = await tx.lead.findFirst({ where: { id, facility: facilityWhere(scope) }, include: { reservations: { select: { status: true, journey: true, convertedTenancyId: true, convertedTenancy: { select: { status: true } } } } } });
    if (!lead) throw new Error("NOT_FOUND");
    const candidateIds = lead.reservations.flatMap(r => r.status === "CONVERTED" && r.convertedTenancyId ? [r.convertedTenancyId] : []);
    const converted = (await legacyHandedOverLeadIds(scope,[lead],tx)).has(lead.id) || (candidateIds.length > 0 && Boolean(await tx.auditEvent.findFirst({ where: { organisationId: scope.organisationId, facilityId: lead.facilityId, entityType: "Tenancy", entityId: { in: candidateIds }, action: "tenancy.key_handover_confirmed" }, select: { id: true } })));
    const hasConvertedBooking = lead.reservations.some(r => r.status === "CONVERTED");
    const displayedStage = converted ? "WON" : lead.stage === "WON" ? "HANDOVER_REVIEW" : lead.stage;
    const lossReason = input.stage === "LOST"
      ? (input.lossReason === undefined && lead.stage === "LOST" ? lead.lossReason : input.lossReason?.trim()) || null
      : null;
    if (input.stage === "LOST" && !hasLeadLossReason(lossReason)) throw new Error("LEAD_LOSS_REASON_REQUIRED");
    if (input.stage === "HANDOVER_REVIEW" && displayedStage !== "HANDOVER_REVIEW") throw new Error("LEAD_BOOKING_STAGE");
    if (input.stage === "WON" && !converted) throw new Error("LEAD_BOOKING_STAGE");
    if (input.stage === "RESERVED" && !hasConvertedBooking && !lead.reservations.some(r => r.status === "ACTIVE" && r.journey === "RENTAL")) throw new Error("LEAD_BOOKING_STAGE");
    if ((converted || lead.reservations.some(r => ["ACTIVE", "CONVERTED"].includes(r.status))) && input.stage !== displayedStage) throw new Error("LEAD_BOOKING_STAGE");
    const assignedToId = input.assignedToId === undefined ? lead.assignedToId : input.assignedToId;
    if (assignedToId && assignedToId !== lead.assignedToId && !await eligibleLeadOwner(tx, scope.organisationId, lead.facilityId, { id: assignedToId })) throw new Error("LEAD_ASSIGNEE_INELIGIBLE");
    let location = lead.enquiryLocation;
    if (input.enquiryLocation !== undefined) {
      const previous = readEnquiryLocation(lead.enquiryLocation);
      const recorded = recordEnquiryLocation(input.enquiryLocation, "STAFF_RECORDED");
      const fields = ["city", "province", "postalCode", "country"] as const;
      if (!fields.every(field => (previous?.[field] || "") === (recorded?.[field] || ""))) location = recorded ?? null;
    }
    const changed = await tx.lead.updateMany({ where: { id, updatedAt: new Date(input.updatedAt) }, data: {
      ...(input.enquiryLocation !== undefined ? { enquiryLocation: location ?? Prisma.DbNull } : {}),
      stage: input.stage === "HANDOVER_REVIEW" ? lead.stage : input.stage, nextActionAt: input.nextActionAt ? new Date(input.nextActionAt) : null,
      lossReason,
      ...(input.expectedMoveIn !== undefined ? { expectedMoveIn: input.expectedMoveIn ? new Date(`${input.expectedMoveIn}T00:00:00.000Z`) : null } : {}),
      notes: input.notes || null, assignedToId,
    } });
    if (changed.count !== 1) throw new Error("CONFLICT");
    if (assignedToId !== lead.assignedToId) await queueLeadAssignment(tx, scope.organisationId, lead.facilityId, id, assignedToId);
    await tx.auditEvent.create({ data: { organisationId: scope.organisationId, facilityId: lead.facilityId, actorId: scope.userId,
      action: "lead.updated", entityType: "Lead", entityId: id,
      before: { expectedMoveIn: lead.expectedMoveIn?.toISOString() ?? null, enquiryLocation: lead.enquiryLocation, stage: lead.stage, lossReason: lead.lossReason, nextActionAt: lead.nextActionAt?.toISOString() ?? null, assignedToId: lead.assignedToId, notes: lead.notes },
      after: { expectedMoveIn: input.expectedMoveIn === undefined ? lead.expectedMoveIn?.toISOString() ?? null : input.expectedMoveIn, enquiryLocation: location, stage: input.stage === "HANDOVER_REVIEW" ? lead.stage : input.stage, lossReason, nextActionAt: input.nextActionAt, assignedToId, notes: input.notes || null } } });
    if(input.marketProfile)await tx.auditEvent.create({data:{organisationId:scope.organisationId,facilityId:lead.facilityId,actorId:scope.userId,action:'lead.market_profile.captured',entityType:'Lead',entityId:id,after:{marketProfile:input.marketProfile}}});
    return { id };
  });
}
