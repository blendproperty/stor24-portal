import { createRoutedLead } from './lead-assignment';
import { leasingCustomerWhere, requireLeasingCustomer } from "./leasing-customer-scope";
export { leasingCustomerWhere, requireLeasingCustomer } from "./leasing-customer-scope";
import {publicInitialRent} from "./public-initial-rent";
import { unitSupportsProduct } from "@/lib/product-line";
import { releaseLeadBookingStage } from "@/lib/lead-booking-stage";
import { requireOperationalUnit } from "@/lib/floor-availability-service";
import { unitIsOperational, floorMapSelection } from "@/lib/floor-availability";
import { createHash, randomUUID } from "node:crypto";
import {initialRentPreview,type InitialRentPolicy} from './proration-preview';
import {southAfricaDateKey} from './south-africa-time';
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { moveOutSchema } from "@/lib/validators";
import { assertMoveOutDatePolicy } from "@/lib/move-out-date-policy";
import { welcomeTenantWhenReady } from "@/lib/tenant-welcome-email";
import { facilityWhere, requireFacility, type RequestScope } from "@/lib/scope";
import { revokeBiometricAccess } from "@/lib/biometric-access-service";
import { reconcileCustomerAndCompanyPeople } from "@/lib/hikcentral-customer-access";
import { sendWhatsAppTemplate } from "@/lib/whatsapp";
import {
  LEASE_CLAUSE_KEYS,
  type LeaseClauseKey,
} from "@/lib/lease-agreement-content";
import {
  blendSignTemplateKey,
  type BlendSignEnvelope,
  closeBlendSignForPaperAgreement,
} from "@/lib/blendsign-client";
import { formatSouthAfricaDate } from "@/lib/south-africa-time";

type Tx = Omit<
  PrismaClient,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends"
>;

const SIGNING_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const PENDING_MOVE_IN_CHARGE_DESCRIPTION =
  "Move-in charge (pending lease signature)";
export const COMPLETED_MOVE_IN_CHARGE_DESCRIPTION = "Move-in charge";

function audit(
  tx: Tx,
  scope: RequestScope,
  action: string,
  entityType: string,
  entityId: string,
  facilityId?: string,
  before?: Prisma.InputJsonValue,
  after?: Prisma.InputJsonValue,
) {
  return tx.auditEvent.create({
    data: {
      organisationId: scope.organisationId,
      facilityId,
      actorId: scope.userId,
      action,
      entityType,
      entityId,
      before,
      after,
    },
  });
}

function completeMoveInCharge(tx: Tx, accountId: string) {
  return tx.ledgerEntry.updateMany({
    where: {
      accountId,
      type: "CHARGE",
      description: PENDING_MOVE_IN_CHARGE_DESCRIPTION,
    },
    data: { description: COMPLETED_MOVE_IN_CHARGE_DESCRIPTION },
  });
}

export function hashDocument(content: string) {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

export function moveInReservationWhere(input: {
  reservationId: string;
  facilityId: string;
  customerId: string;
  unitId: string;
}): Prisma.ReservationWhereInput {
  return {
    id: input.reservationId,
    facilityId: input.facilityId,
    customerId: input.customerId,
    unitId: input.unitId,
    status: "ACTIVE",
  };
}

export async function listLeasing(scope: RequestScope, includeHandovers = false) {
  const facilities = await db.facility.findMany({
    where: facilityWhere(scope),
    orderBy: { name: "asc" },
    include: {
      maps: { select: { name: true } },
      unitTypes: { orderBy: { name: "asc" } },
      units: { include: { unitType: true, mapElements: floorMapSelection }, orderBy: { number: "asc" } },
    },
  });
  const facilityIds = facilities.map((facility) => facility.id);
  const relatedFacilityWhere = scope.unrestrictedFacilities
    ? {}
    : { facilityId: { in: facilityIds } };
  const [customers, leads, reservations, tenancies] = await Promise.all([
    db.customer.findMany({
      where: leasingCustomerWhere(scope, facilityIds),
      include: {
        leads: {
          where: relatedFacilityWhere,
          orderBy: { updatedAt: "desc" },
          take: 10,
        },
        reservations: {
          where: relatedFacilityWhere,
          include: { facility: true, unit: true, publicLease: { select: { id: true, status: true, version: true, paymentMethod: true, signedAt: true, signedPdfSha256: true, mandate: { select: { status: true, reference: true, signedPdfSha256: true } } } } },
          orderBy: { updatedAt: "desc" },
          take: 10,
        },
        tenancies: {
          where: relatedFacilityWhere,
          include: {
            facility: true,
            mandateSession: { select: { mandate: { select: { id: true, reference: true, status: true, signedPdfSha256: true } } } },
            account: true,
            occupancies: {
              include: { unit: { include: { unitType: true } } },
              orderBy: { startDate: "desc" },
            },
            documents: {
              where: { type: "LEASE_AGREEMENT" },
              orderBy: { createdAt: "desc" },
              take: 1,
            },
          },
          orderBy: { updatedAt: "desc" },
        },
      },
      orderBy: { updatedAt: "desc" },
    }),
    db.lead.findMany({
      where: { facilityId: { in: facilityIds } },
      include: { customer: true, desiredUnitType: true, facility: true },
      orderBy: { updatedAt: "desc" },
    }),
    db.reservation.findMany({
      where: { facilityId: { in: facilityIds } },
      include: { customer: true, unit: true, facility: true, publicLease: { select: { status: true } }, convertedTenancy: { select: { id: true, status: true } } },
      orderBy: { updatedAt: "desc" },
    }),
    db.tenancy.findMany({
      where: { facilityId: { in: facilityIds } },
      include: {
        customer: true,
        account: true,
        facility: true,
        occupancies: {
          include: { unit: true },
          orderBy: { startDate: "desc" },
        },
        documents: {
          where: { type: "LEASE_AGREEMENT" },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
      orderBy: { updatedAt: "desc" },
    }),
  ]);
  const customerTenancies = customers.flatMap(customer => customer.tenancies);
  const handovers = includeHandovers && customerTenancies.length ? await db.auditEvent.findMany({
    where: { organisationId: scope.organisationId, facilityId: { in: facilityIds }, entityType: "Tenancy", entityId: { in: customerTenancies.map(t => t.id) }, action: "tenancy.key_handover_confirmed" },
    select: { entityId: true, facilityId: true },
  }) : [];
  const handedOver = new Set(handovers.map(event => `${event.facilityId}:${event.entityId}`));
  return { facilities: facilities.map(facility => ({ ...facility, units: facility.units.map(unit => ({ ...unit, floorOperational: unitIsOperational(unit, facility.closedFloors) })) })), customers: customers.map(customer => ({ ...customer, tenancies: customer.tenancies.map(tenancy => ({ ...tenancy, handedOver: handedOver.has(`${tenancy.facilityId}:${tenancy.id}`) })) })), leads, reservations, tenancies };
}

export async function createFacility(
  scope: RequestScope,
  data: Omit<Prisma.FacilityUncheckedCreateInput, "organisationId">,
) {
  if (!scope.unrestrictedFacilities) throw new Error("FORBIDDEN");
  return db.$transaction(async (tx) => {
    const entity = await tx.facility.create({
      data: { ...data, organisationId: scope.organisationId },
    });
    await audit(
      tx,
      scope,
      "facility.created",
      "Facility",
      entity.id,
      entity.id,
      undefined,
      entity as unknown as Prisma.InputJsonValue,
    );
    return entity;
  });
}

export async function createUnitType(
  scope: RequestScope,
  data: Prisma.UnitTypeUncheckedCreateInput,
) {
  await requireFacility(scope, data.facilityId);
  return db.$transaction(async (tx) => {
    const entity = await tx.unitType.create({ data });
    await audit(
      tx,
      scope,
      "unit_type.created",
      "UnitType",
      entity.id,
      data.facilityId,
    );
    return entity;
  });
}

export async function createUnit(
  scope: RequestScope,
  data: Prisma.UnitUncheckedCreateInput,
) {
  await requireFacility(scope, data.facilityId);
  const type = await db.unitType.findFirst({
    where: { id: data.unitTypeId, facilityId: data.facilityId },
  });
  if (!type) throw new Error("FACILITY_FORBIDDEN");
  return db.$transaction(async (tx) => {
    const entity = await tx.unit.create({ data });
    await audit(tx, scope, "unit.created", "Unit", entity.id, data.facilityId);
    return entity;
  });
}

export async function createCustomer(
  scope: RequestScope,
  data: Omit<Prisma.CustomerUncheckedCreateInput, "organisationId">,
) {
  return db.$transaction(async (tx) => {
    const entity = await tx.customer.create({
      data: { ...data, organisationId: scope.organisationId },
    });
    await audit(tx, scope, "customer.created", "Customer", entity.id);
    return entity;
  });
}

export async function createLead(
  scope: RequestScope,
  data: Prisma.LeadUncheckedCreateInput,
) {
  await requireFacility(scope, data.facilityId);
  if (data.customerId) await requireLeasingCustomer(scope, data.customerId);
  if (data.desiredUnitTypeId && !await db.unitType.findFirst({ where: { id: data.desiredUnitTypeId, facilityId: data.facilityId } })) throw new Error("FORBIDDEN");
  if (data.assignedToId && !await db.user.findFirst({ where: { id: data.assignedToId, organisationId: scope.organisationId, active: true, roleAssignments: { some: { OR: [{ facilityId: data.facilityId }, { facilityId: null }] } } } })) throw new Error("FORBIDDEN");
  return db.$transaction(async (tx) => {
    const entity = data.assignedToId ? await tx.lead.create({ data }) : (await createRoutedLead(tx, scope.organisationId, data)).lead;
    await audit(tx, scope, "lead.created", "Lead", entity.id, data.facilityId);
    return entity;
  });
}

export async function createReservation(
  scope: RequestScope,
  data: Prisma.ReservationUncheckedCreateInput,
) {
  await requireFacility(scope, data.facilityId);
  return db.$transaction(tx => createReservationTransaction(tx, scope, data));
}

async function createReservationTransaction(tx: Prisma.TransactionClient, scope: RequestScope, data: Prisma.ReservationUncheckedCreateInput) {
    await requireOperationalUnit(tx, data.facilityId, data.unitId);
    const unit = await tx.unit.findFirst({
      where: {
        id: data.unitId,
        facilityId: data.facilityId,
        status: "AVAILABLE",
      },
      include: { unitType: true, mapElements: floorMapSelection },
    });
    const customer = await requireLeasingCustomer(scope, data.customerId, tx);
    if (data.leadId) await tx.$queryRaw`SELECT "id" FROM "Lead" WHERE "id" = ${data.leadId} FOR UPDATE`;
    const lead = data.leadId
      ? await tx.lead.findFirst({
          where: {
            id: data.leadId,
            facilityId: data.facilityId,
            customerId: data.customerId,
          },
        })
      : null;
    if (!unit || !customer || (data.leadId && !lead))
      throw new Error("CONFLICT");
    const productLine = lead?.productLine === "MICRO_WAREHOUSE" ? "MICRO_WAREHOUSE" : "STORAGE";
    if (productLine === "MICRO_WAREHOUSE" && !unitSupportsProduct(unit, productLine)) throw new Error("CONFLICT");
    const entity = await tx.reservation.create({ data: { ...data, productLine, businessDetails: lead?.businessDetails ?? undefined } });
    await tx.unit.update({
      where: { id: unit.id },
      data: { status: "RESERVED" },
    });
    if (lead) {
      await tx.lead.update({
        where: { id: lead.id },
        data: { stage: "RESERVED" },
      });
      await audit(tx, scope, "lead.stage_changed", "Lead", lead.id, data.facilityId, { stage: lead.stage }, { stage: "RESERVED", reservationId: entity.id });
    }
    await audit(
      tx,
      scope,
      "reservation.created",
      "Reservation",
      entity.id,
      data.facilityId,
    );
    return entity;
}

export async function createReservationBatch(scope: RequestScope, items: Prisma.ReservationUncheckedCreateInput[]) {
  if (items.length < 2 || items.length > 20 || items.some(item => item.leadId || item.facilityId !== items[0].facilityId || item.customerId !== items[0].customerId) || new Set(items.map(item => item.unitId)).size !== items.length) throw new Error("CONFLICT");
  await requireFacility(scope, items[0].facilityId);
  return db.$transaction(async tx => {
    const saved = [];
    for (const item of [...items].sort((a, b) => a.unitId.localeCompare(b.unitId))) saved.push(await createReservationTransaction(tx, scope, item));
    return saved;
  }, { timeout: 30000 });
}

export async function cancelReservation(
  scope: RequestScope,
  reservationId: string,
) {
  const reservation = await db.reservation.findFirst({
    where: { id: reservationId },
    include: {
      unit: true,
      publicPaymentSessions: { select: { provider: true } },
      convertedTenancy: {
        include: {
          occupancies: { select: { id: true, status: true } },
          documents: { select: { id: true, type: true, signedAt: true } },
          account: {
            select: {
              payments: {
                where: { status: "SUCCEEDED" },
                select: { id: true },
              },
            },
          },
        },
      },
    },
  });
  if (!reservation) throw new Error("NOT_FOUND");
  await requireFacility(scope, reservation.facilityId);
  if (reservation.status !== "ACTIVE") throw new Error("CONFLICT");
  return db.$transaction(async (tx) => {
    const claimed = await tx.reservation.updateMany({
      where: { id: reservation.id, status: "ACTIVE", publicLease: { isNot: { status: "SIGNED" } } },
      data: { status: "CANCELLED" },
    });
    if (!claimed.count) throw new Error("SIGNED_RESERVATION_REQUIRES_HANDOVER");
    const entity = await tx.reservation.findUniqueOrThrow({ where: { id: reservation.id } });
    const tenancy = reservation.convertedTenancy;
    const safeUatDraft =
      tenancy &&
      tenancy.status === "DRAFT" &&
      tenancy.occupancies.every(
        (occupancy) => occupancy.status === "PENDING",
      ) &&
      tenancy.documents.every(
        (document) =>
          document.type === "LEASE_AGREEMENT_UAT" && !document.signedAt,
      ) &&
      tenancy.account.payments.length === 0 &&
      reservation.publicPaymentSessions.every(
        (session) => session.provider === "STOR24_SIMULATOR",
      );
    if (safeUatDraft && tenancy) {
      await tx.occupancy.updateMany({
        where: { tenancyId: tenancy.id, status: "PENDING" },
        data: {
          status: "CANCELLED",
          endDate: new Date(),
          accessState: "REVOKED",
        },
      });
      await tx.document.updateMany({
        where: { tenancyId: tenancy.id, signedAt: null },
        data: { status: "CANCELLED", signingToken: null },
      });
      await tx.tenancy.update({
        where: { id: tenancy.id },
        data: { status: "CANCELLED", endDate: new Date() },
      });
      await audit(
        tx,
        scope,
        "tenancy.cancelled_with_uat_reservation",
        "Tenancy",
        tenancy.id,
        reservation.facilityId,
      );
    }
    const otherActive = await tx.reservation.count({
      where: {
        unitId: reservation.unitId,
        status: "ACTIVE",
        id: { not: reservation.id },
      },
    });
    const blockingOccupancy = await tx.occupancy.count({
      where: {
        unitId: reservation.unitId,
        status: { in: ["PENDING", "ACTIVE", "NOTICE_GIVEN"] },
      },
    });
    const released =
      !otherActive && !blockingOccupancy
        ? await tx.unit.updateMany({
            where: { id: reservation.unitId, status: "RESERVED" },
            data: { status: "AVAILABLE" },
          })
        : { count: 0 };
    await releaseLeadBookingStage(tx, { leadId: reservation.leadId, facilityId: reservation.facilityId, organisationId: scope.organisationId, actorId: scope.userId, reservationId: reservation.id });
    await audit(
      tx,
      scope,
      "reservation.cancelled",
      "Reservation",
      entity.id,
      reservation.facilityId,
    );
    if (!released.count)
      await audit(
        tx,
        scope,
        "reservation.cancelled_unit_retained",
        "Unit",
        reservation.unitId,
        reservation.facilityId,
      );
    return {
      ...entity,
      unitReleased: released.count === 1,
      blockers: {
        activeReservations: otherActive,
        pendingOrActiveOccupancies: blockingOccupancy,
      },
    };
  });
}

export async function extendReservation(
  scope: RequestScope,
  reservationId: string,
  holdExpiresAt: Date,
  reason: string,
) {
  const reservation = await db.reservation.findFirst({
    where: { id: reservationId },
  });
  if (!reservation) throw new Error("NOT_FOUND");
  await requireFacility(scope, reservation.facilityId);
  const now = new Date();
  if (
    reservation.status !== "ACTIVE" ||
    holdExpiresAt <= now ||
    (reservation.holdExpiresAt && holdExpiresAt <= reservation.holdExpiresAt)
  )
    throw new Error("CONFLICT");
  return db.$transaction(async (tx) => {
    const claimed = await tx.reservation.updateMany({
      where: { id: reservation.id, status: "ACTIVE", holdExpiresAt: reservation.holdExpiresAt },
      data: { holdExpiresAt },
    });
    if (claimed.count !== 1) throw new Error("CONFLICT");
    const entity = await tx.reservation.findUniqueOrThrow({ where: { id: reservation.id } });
    await audit(
      tx,
      scope,
      "reservation.extended",
      "Reservation",
      entity.id,
      entity.facilityId,
      {
        holdExpiresAt: reservation.holdExpiresAt?.toISOString() ?? null,
      } as Prisma.InputJsonValue,
      {
        holdExpiresAt: holdExpiresAt.toISOString(),
        reason,
      } as Prisma.InputJsonValue,
    );
    return entity;
  });
}

export async function expireReservation(
  scope: RequestScope,
  reservationId: string,
  reason: string,
) {
  const reservation = await db.reservation.findFirst({
    where: { id: reservationId },
  });
  if (!reservation) throw new Error("NOT_FOUND");
  await requireFacility(scope, reservation.facilityId);
  if (
    reservation.status !== "ACTIVE" ||
    !reservation.holdExpiresAt ||
    reservation.holdExpiresAt > new Date()
  )
    throw new Error("CONFLICT");
  const previousHoldExpiresAt = reservation.holdExpiresAt;
  return db.$transaction(async (tx) => {
    const claimed = await tx.reservation.updateMany({
      where: { id: reservation.id, status: "ACTIVE", holdExpiresAt: { lte: new Date() }, publicLease: { isNot: { status: "SIGNED" } } },
      data: {
        status: "EXPIRED",
        verificationCodeHash: null,
        verificationExpiresAt: null,
      },
    });
    if (claimed.count !== 1) throw new Error("SIGNED_RESERVATION_REQUIRES_HANDOVER");
    const entity = await tx.reservation.findUniqueOrThrow({ where: { id: reservation.id } });
    const otherActive = await tx.reservation.count({
      where: {
        unitId: reservation.unitId,
        status: "ACTIVE",
        id: { not: reservation.id },
      },
    });
    const blockingOccupancy = await tx.occupancy.count({
      where: {
        unitId: reservation.unitId,
        status: { in: ["PENDING", "ACTIVE", "NOTICE_GIVEN"] },
      },
    });
    const released =
      !otherActive && !blockingOccupancy
        ? await tx.unit.updateMany({
            where: { id: reservation.unitId, status: "RESERVED" },
            data: { status: "AVAILABLE" },
          })
        : { count: 0 };
    await releaseLeadBookingStage(tx, { leadId: reservation.leadId, facilityId: reservation.facilityId, organisationId: scope.organisationId, actorId: scope.userId, reservationId: reservation.id });
    await audit(
      tx,
      scope,
      "reservation.expired",
      "Reservation",
      entity.id,
      entity.facilityId,
      {
        status: reservation.status,
        holdExpiresAt: previousHoldExpiresAt.toISOString(),
      } as Prisma.InputJsonValue,
      {
        status: entity.status,
        reason,
        unitReleased: released.count === 1,
      } as Prisma.InputJsonValue,
    );
    if (!released.count)
      await audit(
        tx,
        scope,
        "reservation.expired_unit_retained",
        "Unit",
        reservation.unitId,
        reservation.facilityId,
      );
    return {
      ...entity,
      unitReleased: released.count === 1,
      blockers: {
        activeReservations: otherActive,
        pendingOrActiveOccupancies: blockingOccupancy,
      },
    };
  });
}

/**
 * Starts a move-in for a BlendSign lease. Creates the Account, a DRAFT
 * Tenancy, a PENDING Occupancy (the unit stays RESERVED, not OCCUPIED),
 * and a pending Document carrying the selected template and idempotency
 * key. The caller creates the external envelope after this transaction,
 * keeping the database transaction free of network calls.
 *
 * Signature retains the hold. Key handover activates the tenancy and unit.
 */
type MoveInInput = {
    reservationId?: string;
    facilityId: string;
    customerId: string;
    unitId: string;
    startDate: Date;
    monthlyRate?: number;
    initialCharge: number;
    initialRentPolicy?:InitialRentPolicy & {approvalReference:string};
    accessState: string;
    paymentMethod: "DEBIT_ORDER" | "CARD" | "EFT" | "OTHER";
    simulation?: boolean;
    paperAgreement?: boolean;
};

async function moveInTransaction(tx: Prisma.TransactionClient, scope: RequestScope, input: MoveInInput, accountNumber = `ST24-${Date.now().toString(36).toUpperCase()}`) {
    await requireOperationalUnit(tx, input.facilityId, input.unitId);
    await tx.$queryRaw`SELECT "id" FROM "Unit" WHERE "id" = ${input.unitId} FOR UPDATE`;
    const blockingOccupancy = await tx.occupancy.count({ where: { unitId: input.unitId, status: { in: ["PENDING", "ACTIVE", "NOTICE_GIVEN", "TRANSFERRING"] } } });
    const activeReservations = await tx.reservation.findMany({ where: { unitId: input.unitId, status: "ACTIVE" }, select: { id: true, publicLease: { select: { status: true } } } });
    if (blockingOccupancy || activeReservations.some(reservation => reservation.id !== input.reservationId)) throw new Error("CONFLICT");
    // A signed online booking must use the guarded handover, never a second signing envelope.
    if (activeReservations.some(reservation => reservation.publicLease?.status === "SIGNED")) throw new Error("SIGNED_RESERVATION_REQUIRES_HANDOVER");
    const unit = await tx.unit.findFirst({
      where: {
        id: input.unitId,
        facilityId: input.facilityId,
        status: { in: ["AVAILABLE", "RESERVED"] },
      },
      include: { unitType: true },
    });
    const customer = await requireLeasingCustomer(scope, input.customerId, tx);
    const facility = await tx.facility.findFirst({
      where: { id: input.facilityId },
    });
    const reservation = input.reservationId
      ? await tx.reservation.findFirst({
          where: moveInReservationWhere({
            ...input,
            reservationId: input.reservationId,
          }),
        })
      : null;
    if (
      !unit ||
      !customer ||
      !facility ||
      (input.reservationId && !reservation)
    )
      throw new Error("CONFLICT");
    const account = await tx.account.create({
      data: {
        customerId: customer.id,
        accountNumber,
      },
    });
    const monthlyRate = input.monthlyRate ?? unit.monthlyRate;
    const tenancy = await tx.tenancy.create({
      data: {
        facilityId: input.facilityId,
        customerId: customer.id,
        accountId: account.id,
        productLine: reservation?.productLine ?? "STORAGE",
        businessDetails: reservation?.businessDetails ?? undefined,
        status: "DRAFT",
        startDate: input.startDate,
        paymentMethod: input.paymentMethod,
        occupancies: {
          create: {
            unitId: unit.id,
            status: "PENDING",
            startDate: input.startDate,
            monthlyRate,
            accessState: input.accessState,
          },
        },
      },
    });
    // Hold the unit while the lease is out for signature, but do not occupy it yet.
    await tx.unit.update({
      where: { id: unit.id },
      data: { status: "RESERVED" },
    });
    const sentAt = new Date();
    const expiresAt = new Date(sentAt.getTime() + SIGNING_LINK_TTL_MS);
    const document = await tx.document.create({
      data: {
        tenancyId: tenancy.id,
        type: input.simulation ? "LEASE_AGREEMENT_UAT" : "LEASE_AGREEMENT",
        storageKey: input.paperAgreement ? "paper:pending" : "blendsign:pending",
        provider: input.paperAgreement ? "PAPER" : "BLENDSIGN",
        templateKey: input.paperAgreement ? null : blendSignTemplateKey(input.paymentMethod),
        idempotencyKey: `stor24-lease:${tenancy.id}`,
        status: "PENDING",
        sentAt: input.paperAgreement ? null : sentAt,
        expiresAt: input.paperAgreement ? null : expiresAt,
      },
    });
    const bookedRent=reservation?.initialRentSnapshot?publicInitialRent(reservation):null;
    if(bookedRent&&(Number(monthlyRate)!==Number(reservation!.quotedRate)||southAfricaDateKey(input.startDate)!==southAfricaDateKey(reservation!.intendedMoveIn!)))throw Error("BOOKED_INITIAL_RENT_CHANGED");
    if(bookedRent)input.initialRentPolicy={...bookedRent.policy!,approvalReference:`Public booking ${reservation!.id}`};
    const calculated=input.initialRentPolicy?initialRentPreview(Number(monthlyRate),southAfricaDateKey(input.startDate),input.initialRentPolicy):null;
    if(input.initialRentPolicy&&!calculated)throw Error('INVALID_INITIAL_RENT_POLICY');
    if(calculated){for(const line of calculated.lines)if(line.amount>0)await tx.ledgerEntry.create({data:{accountId:account.id,type:'CHARGE',amount:line.amount,description:PENDING_MOVE_IN_CHARGE_DESCRIPTION,effectiveAt:input.startDate,externalRef:`RENT-${line.period}`,createdById:scope.userId,metadata:{initialRentPolicy:input.initialRentPolicy!,coveredPeriod:line.period,moveIn:southAfricaDateKey(input.startDate)}}});await tx.account.update({where:{id:account.id},data:{balance:{increment:calculated.total}}});await tx.auditEvent.create({data:{organisationId:scope.organisationId,facilityId:input.facilityId,actorId:scope.userId,action:'tenancy.initial_rent.calculated',entityType:'Tenancy',entityId:tenancy.id,after:{policy:input.initialRentPolicy!,lines:calculated.lines,total:calculated.total}}});}
    if (!calculated && input.initialCharge > 0) {
      await tx.ledgerEntry.create({
        data: {
          accountId: account.id,
          type: "CHARGE",
          amount: input.initialCharge,
          description: PENDING_MOVE_IN_CHARGE_DESCRIPTION,
          effectiveAt: input.startDate,
          createdById: scope.userId,
        },
      });
      await tx.account.update({
        where: { id: account.id },
        data: { balance: { increment: input.initialCharge } },
      });
    }
    if (reservation)
      await tx.reservation.update({
        where: { id: reservation.id },
        data: { status: "CONVERTED", convertedTenancyId: tenancy.id },
      });
    await audit(
      tx,
      scope,
      input.paperAgreement ? "tenancy.paper_lease_prepared" : "tenancy.lease_sent_for_signature",
      "Tenancy",
      tenancy.id,
      input.facilityId,
    );
    return { tenancy, document, customer, facility, unit };
}

export async function moveIn(scope: RequestScope, input: MoveInInput) {
  await requireFacility(scope, input.facilityId);
  const result = await db.$transaction(tx => moveInTransaction(tx, scope, input));
  if (!input.simulation) await welcomeTenantWhenReady(result.customer.id, scope.organisationId, { kind: "TENANCY", id: result.tenancy.id, facilityId: result.tenancy.facilityId });
  return result;
}

export async function moveInBatch(scope: RequestScope, requestKey: string, inputs: MoveInInput[]) {
  if (!inputs.length || inputs.length > 20 || inputs.some(i => i.reservationId || i.simulation || i.facilityId !== inputs[0].facilityId || i.customerId !== inputs[0].customerId) || new Set(inputs.map(i => i.unitId)).size !== inputs.length) throw new Error("CONFLICT");
  await requireFacility(scope, inputs[0].facilityId);
  const ordered = [...inputs].sort((a, b) => a.unitId.localeCompare(b.unitId));
  const requestHash = createHash("sha256").update(JSON.stringify(ordered)).digest("hex");
  const batch = await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scope.organisationId + ':' + requestKey}, 0))`;
    const previous = await tx.multiUnitMoveIn.findUnique({ where: { organisationId_requestKey: { organisationId: scope.organisationId, requestKey } }, include: { items: true } });
    if (previous) {
      if (previous.requestHash !== requestHash || previous.facilityId !== inputs[0].facilityId || previous.customerId !== inputs[0].customerId) throw new Error("CONFLICT");
      await requireLeasingCustomer(scope, previous.customerId, tx);
      return previous;
    }
    const customer = await requireLeasingCustomer(scope, inputs[0].customerId, tx);
    if (!customer.email) throw new Error("CUSTOMER_EMAIL_REQUIRED");
    const documents: { unitId: string; unitNumber: string; documentId: string; accountId: string; tenancyId: string }[] = [];
    for (const input of ordered) {
      await requireOperationalUnit(tx, input.facilityId, input.unitId);
      const available = await tx.unit.findFirst({ where: { id: input.unitId, facilityId: input.facilityId, status: "AVAILABLE" }, select: { id: true } });
      if (!available) throw new Error("CONFLICT");
      const result = await moveInTransaction(tx, scope, input, `ST24-${randomUUID()}`);
      documents.push({ unitId: input.unitId, unitNumber: result.unit.number, documentId: result.document.id, accountId: result.tenancy.accountId, tenancyId: result.tenancy.id });
    }
    return tx.multiUnitMoveIn.create({ data: { organisationId: scope.organisationId, facilityId: inputs[0].facilityId, customerId: inputs[0].customerId, requestKey, requestHash, items: { create: documents } }, include: { items: true } });
  }, { timeout: 30000 });
  const first = batch.items[0];
  await welcomeTenantWhenReady(batch.customerId, scope.organisationId, { kind: "TENANCY", id: first.tenancyId, facilityId: batch.facilityId });
  return batch;
}

export type MoveInResult = Awaited<ReturnType<typeof moveIn>>;

export async function attachBlendSignEnvelope(
  scope: RequestScope,
  documentId: string,
  envelope: BlendSignEnvelope,
) {
  const document = await db.document.findFirst({
    where: { id: documentId },
    include: { tenancy: true },
  });
  if (!document) throw new Error("NOT_FOUND");
  await requireFacility(scope, document.tenancy.facilityId);
  return db.$transaction(async (tx) => {
    const updated = await tx.document.update({
      where: { id: document.id },
      data: {
        externalId: envelope.envelopeId,
        storageKey: `blendsign:${envelope.envelopeId}`,
        status: envelope.status,
      },
    });
    await audit(
      tx,
      scope,
      "tenancy.blendsign_envelope_created",
      "Document",
      document.id,
      document.tenancy.facilityId,
      undefined,
      {
        envelopeId: envelope.envelopeId,
        templateKey: document.templateKey,
      } as Prisma.InputJsonValue,
    );
    return updated;
  });
}

export async function completeBlendSignEnvelope(envelopeId: string) {
  return db.$transaction(async (tx) => {
    const initial = await tx.document.findUnique({
      where: { externalId: envelopeId },
      include: { tenancy: { include: { occupancies: true, facility: true } } },
    });
    if (!initial) throw new Error("NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "Facility" WHERE "id" = ${initial.tenancy.facilityId} FOR UPDATE`;
    const document = await tx.document.findUnique({
      where: { externalId: envelopeId },
      include: { tenancy: { include: { occupancies: true, facility: true } } },
    });
    if (!document) throw new Error("NOT_FOUND");
    if (document.tenancy.facilityId !== initial.tenancy.facilityId) throw new Error("CONFLICT");
    if (document.provider === "PAPER" || document.status === "SIGNED")
      return {
        tenancyId: document.tenancyId,
        idempotent: true,
        simulation: document.type === "LEASE_AGREEMENT_UAT",
      };
    if (document.type === "LEASE_AGREEMENT_UAT") {
      await tx.document.update({
        where: { id: document.id },
        data: { status: "SIGNED", signedAt: new Date() },
      });
      await tx.auditEvent.create({
        data: {
          organisationId: document.tenancy.facility.organisationId,
          facilityId: document.tenancy.facilityId,
          actorId: null,
          action: "tenancy.uat_lease_signed",
          entityType: "Document",
          entityId: document.id,
          after: { envelopeId, simulated: true },
        },
      });
      return {
        tenancyId: document.tenancyId,
        idempotent: false,
        simulation: true,
      };
    }
    const occupancy = document.tenancy.occupancies.find(
      (item) => item.status === "PENDING",
    );
    if (!occupancy) throw new Error("CONFLICT");
    await requireOperationalUnit(tx, document.tenancy.facilityId, occupancy.unitId);
    await completeMoveInCharge(tx, document.tenancy.accountId);
    await tx.document.update({
      where: { id: document.id },
      data: { status: "SIGNED", signedAt: new Date() },
    });
    await tx.auditEvent.create({
      data: {
        organisationId: document.tenancy.facility.organisationId,
        facilityId: document.tenancy.facilityId,
        actorId: null,
        action: "tenancy.blendsign_completed",
        entityType: "Document",
        entityId: document.id,
        after: { envelopeId },
      },
    });
    return { tenancyId: document.tenancyId, idempotent: false };
  });
}

export async function recordPaperAgreement(scope: RequestScope, id: string, bytes: Uint8Array, closeSigning = closeBlendSignForPaperAgreement) {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const where = { id, type: "LEASE_AGREEMENT", provider: { in: ["PAPER", "BLENDSIGN"] }, tenancy: { facility: facilityWhere(scope), customer: { organisationId: scope.organisationId } } };
  const include = { tenancy: { include: { account: { select: { customerId: true } }, occupancies: { where: { status: "PENDING" as const } }, documents: { where: { id: { not: id }, type: "LEASE_AGREEMENT", signedAt: { not: null } }, select: { id: true }, take: 1 } } } };
  const initial = await db.document.findFirst({ where, include });
  if (!initial) throw new Error("NOT_FOUND");
  if (initial.provider === "PAPER" && initial.status === "SIGNED" && initial.sha256 === sha256) return { id };

  const existingElectronic = initial.provider === "BLENDSIGN";
  const eligibleStatuses = existingElectronic ? ["SENT", "PARTIALLY_SIGNED", "EXPIRED", "DECLINED", "VOIDED"] : ["PENDING"];
  const { tenancy } = initial;
  if (initial.signedAt || !eligibleStatuses.includes(initial.status) || tenancy.status !== "DRAFT" ||
    tenancy.account.customerId !== tenancy.customerId || tenancy.occupancies.length !== 1 || tenancy.documents.length) throw new Error("CONFLICT");
  const [occupancy] = tenancy.occupancies;

  return db.$transaction(async tx => {
    await requireOperationalUnit(tx, tenancy.facilityId, occupancy.unitId);
    await tx.$queryRaw`SELECT "id" FROM "Tenancy" WHERE "id" = ${tenancy.id} FOR UPDATE`;
    const current = await tx.document.findFirst({ where, include });
    if (current?.provider === "PAPER" && current.status === "SIGNED" && current.sha256 === sha256) return { id };
    if (!current || current.tenancy.status !== "DRAFT" || current.tenancy.account.customerId !== tenancy.customerId ||
      current.tenancy.occupancies.length !== 1 || current.tenancy.occupancies[0].id !== occupancy.id || current.tenancy.documents.length) throw new Error("CONFLICT");
    if (current.provider !== initial.provider || current.externalId !== initial.externalId || current.signedAt || !eligibleStatuses.includes(current.status)) throw new Error("CONFLICT");

    // Close the provider request only after rechecking the locked draft and unit.
    if (existingElectronic) {
      if (!current.externalId) throw new Error("PAPER_SIGNING_CLOSE_UNAVAILABLE");
      await closeSigning(current.externalId, tenancy.id);
    }
    const changed = await tx.document.updateMany({
      where: { ...where, provider: initial.provider, externalId: initial.externalId, status: { in: eligibleStatuses }, signedAt: null },
      data: { provider: "PAPER", status: "SIGNED", signedAt: new Date(), sha256, storageKey: `inline:${sha256}` },
    });
    if (!changed.count) throw new Error("CONFLICT");
    await tx.documentPdf.create({ data: { documentId: id, bytes: new Uint8Array(bytes), sha256 } });
    await completeMoveInCharge(tx, tenancy.accountId);
    await tx.auditEvent.create({ data: { organisationId: scope.organisationId, facilityId: tenancy.facilityId, actorId: scope.userId, action: "tenancy.paper_lease_uploaded", entityType: "Document", entityId: id, after: { sha256, signedPaperAgreementConfirmed: true, ...(existingElectronic ? { closedBlendSignEnvelopeId: initial.externalId } : {}) } } });
    return { id };
  }, { timeout: 12000 });
}

/**
 * Completes a lease e-signature submitted from the public /sign/[token]
 * page. Unauthenticated by design — the signingToken is the credential,
 * generated with 32 random bytes and single-use per Document. On success,
 * records the signature; key handover is a separate step.
 *
 * Throws Error with message NOT_FOUND / ALREADY_SIGNED / EXPIRED /
 * VALIDATION_ERROR so the calling API route can map each to the right
 * HTTP status and customer-facing copy.
 */
export async function completeLeaseSigning(
  token: string,
  input: {
    signerName: string;
    initials: LeaseClauseKey[];
    signerIp: string | null;
    signerUserAgent: string | null;
  },
) {
  const missingClauses = LEASE_CLAUSE_KEYS.filter(
    (key) => !input.initials.includes(key),
  );
  if (missingClauses.length > 0) throw new Error("VALIDATION_ERROR");
  return db.$transaction(async (tx) => {
    const document = await tx.document.findFirst({
      where: { signingToken: token },
      include: { tenancy: { include: { occupancies: true, facility: true } } },
    });
    if (!document) throw new Error("NOT_FOUND");
    if (document.status === "SIGNED") throw new Error("ALREADY_SIGNED");
    if (document.status !== "SENT") throw new Error("NOT_FOUND");
    if (document.expiresAt && document.expiresAt < new Date())
      throw new Error("EXPIRED");
    const tenancy = document.tenancy;
    const occupancy = tenancy.occupancies.find(
      (item) => item.status === "PENDING",
    );
    if (!occupancy) throw new Error("NOT_FOUND");
    await requireOperationalUnit(tx, tenancy.facilityId, occupancy.unitId);
    const initialsRecord = LEASE_CLAUSE_KEYS.map((key) => ({
      clauseKey: key,
      initialedAt: new Date().toISOString(),
    }));
    await completeMoveInCharge(tx, tenancy.accountId);
    await tx.document.update({
      where: { id: document.id },
      data: {
        status: "SIGNED",
        signerName: input.signerName,
        signerIp: input.signerIp,
        signerUserAgent: input.signerUserAgent,
        initials: initialsRecord,
        signedAt: new Date(),
      },
    });
    await tx.auditEvent.create({
      data: {
        organisationId: tenancy.facility.organisationId,
        facilityId: tenancy.facilityId,
        actorId: null,
        action: "tenancy.lease_signed",
        entityType: "Document",
        entityId: document.id,
      },
    });
    return { tenancyId: tenancy.id };
  });
}

/**
 * Read-only lookup for the public /sign/[token] page — deliberately returns
 * only what a signer needs to see (no internal IDs, no other tenants'
 * data). Works for SENT (still to sign), SIGNED (already done — shows a
 * confirmation instead of the form) and expired-but-still-SENT documents.
 */
export async function getLeaseForSigning(token: string) {
  const document = await db.document.findFirst({
    where: { signingToken: token },
    include: {
      tenancy: {
        include: {
          customer: true,
          facility: true,
          occupancies: {
            include: { unit: true },
            orderBy: { createdAt: "asc" },
          },
        },
      },
    },
  });
  if (!document) return null;
  const occupancy = document.tenancy.occupancies[0];
  const customerName =
    document.tenancy.customer.companyName ||
    [document.tenancy.customer.firstName, document.tenancy.customer.lastName]
      .filter(Boolean)
      .join(" ") ||
    "Customer";
  return {
    status: document.status as "SENT" | "SIGNED",
    expired:
      document.status === "SENT" &&
      Boolean(document.expiresAt) &&
      document.expiresAt! < new Date(),
    signerName: document.signerName,
    signedAt: document.signedAt,
    facilityName: document.tenancy.facility.name,
    unitNumber: occupancy?.unit.number ?? "—",
    customerName,
    monthlyRate: Number(occupancy?.monthlyRate ?? 0),
    startDate: document.tenancy.startDate,
    paymentMethod: document.tenancy.paymentMethod as "CARD" | "EFT" | "DEBIT_ORDER",
  };
}

export async function transfer(
  scope: RequestScope,
  input: {
    tenancyId: string;
    toUnitId: string;
    effectiveAt: Date;
    monthlyRate?: number;
  },
) {
  return db.$transaction(async (tx) => {
    const tenancy = await tx.tenancy.findFirst({
      where: {
        id: input.tenancyId,
        status: "ACTIVE",
        facility: facilityWhere(scope),
      },
      include: { occupancies: { where: { status: "ACTIVE" } } },
    });
    if (!tenancy || tenancy.occupancies.length !== 1)
      throw new Error("CONFLICT");
    await requireOperationalUnit(tx, tenancy.facilityId, input.toUnitId);
    const next = await tx.unit.findFirst({
      where: {
        id: input.toUnitId,
        facilityId: tenancy.facilityId,
        status: "AVAILABLE",
      },
    });
    if (!next) throw new Error("CONFLICT");
    const current = tenancy.occupancies[0];
    if (current.unitId === next.id || !Number.isFinite(input.effectiveAt.getTime()) || input.effectiveAt < current.startDate) throw new Error("CONFLICT");
    const claimed = await tx.unit.updateMany({
      where: {
        id: next.id,
        facilityId: tenancy.facilityId,
        status: "AVAILABLE",
      },
      data: { status: "OCCUPIED" },
    });
    if (claimed.count !== 1) throw new Error("CONFLICT");
    await tx.tenancy.update({
      where: { id: tenancy.id },
      data: { status: "ACTIVE" },
    });
    // The occupancy was read before the facility lock. A waiting transfer or
    // move-out may have changed it; never consume the same source twice.
    const moved = await tx.occupancy.updateMany({
      where: { id: current.id, tenancyId: tenancy.id, unitId: current.unitId, status: "ACTIVE", endDate: null },
      data: {
        status: "MOVED_OUT",
        endDate: input.effectiveAt,
        accessState: "REVOKED",
      },
    });
    if (moved.count !== 1) throw new Error("CONFLICT");
    await tx.unit.update({
      where: { id: current.unitId },
      data: { status: "AVAILABLE" },
    });
    const occupancy = await tx.occupancy.create({
      data: {
        tenancyId: tenancy.id,
        unitId: next.id,
        status: "ACTIVE",
        startDate: input.effectiveAt,
        monthlyRate: input.monthlyRate ?? next.monthlyRate,
        accessState: "PENDING",
      },
    });
    await audit(
      tx,
      scope,
      "tenancy.transferred",
      "Tenancy",
      tenancy.id,
      tenancy.facilityId,
      { unitId: current.unitId, occupancyId: current.id },
      { unitId: next.id, occupancyId: occupancy.id, effectiveAt: input.effectiveAt.toISOString(), monthlyRate: Number(occupancy.monthlyRate) },
    );
    return occupancy;
  });
}

export async function giveNotice(
  scope: RequestScope,
  input: { tenancyId: string; noticeDate: Date; plannedMoveOut: Date },
) {
  const tenancy = await db.tenancy.findFirst({
    where: {
      id: input.tenancyId,
      facility: facilityWhere(scope),
      status: "ACTIVE",
    },
  });
  if (!tenancy) throw new Error("NOT_FOUND");
  return db.$transaction(async (tx) => {
    const entity = await tx.tenancy.update({
      where: { id: tenancy.id },
      data: {
        status: "NOTICE_GIVEN",
        noticeDate: input.noticeDate,
        endDate: input.plannedMoveOut,
        occupancies: {
          updateMany: {
            where: { status: "ACTIVE" },
            data: { status: "NOTICE_GIVEN" },
          },
        },
      },
    });
    await audit(
      tx,
      scope,
      "tenancy.notice_given",
      "Tenancy",
      entity.id,
      tenancy.facilityId,
    );
    return entity;
  });
}

export async function moveOut(
  scope: RequestScope,
  input: {
    tenancyId: string;
    movedOutAt: Date;
    finalCharge: number;
    depositAction: "NONE" | "REFUND_DUE" | "APPLY_TO_BALANCE";
    depositAmount: number;
    idempotencyKey: string;
    notes: string;
  },
) {
  input = moveOutSchema.parse(input);
  const existing = await db.tenancy.findFirst({
    where: { id: input.tenancyId, facility: facilityWhere(scope) },
    include: {
      occupancies: { include: { unit: true } },
      customer: true,
      facility: true,
    },
  });
  if (!existing) throw new Error("NOT_FOUND");
  if (input.movedOutAt < existing.startDate) throw new Error("CONFLICT");
  if (existing.noticeDate && input.movedOutAt < existing.noticeDate)
    throw new Error("CONFLICT");

  const previousMoveOut = await db.auditEvent.findFirst({
    where: {
      organisationId: scope.organisationId,
      facilityId: existing.facilityId,
      action: "tenancy.moved_out",
      entityId: existing.id,
      after: { path: ["idempotencyKey"], equals: input.idempotencyKey },
    },
  });
  const previousAfter = previousMoveOut?.after && typeof previousMoveOut.after === "object" && !Array.isArray(previousMoveOut.after)
    ? previousMoveOut.after as Record<string, Prisma.JsonValue>
    : null;
  if (previousAfter && (
    previousAfter.movedOutAt !== input.movedOutAt.toISOString() ||
    Number(previousAfter.finalCharge) !== input.finalCharge ||
    previousAfter.depositAction !== input.depositAction ||
    Number(previousAfter.depositAmount) !== input.depositAmount ||
    previousAfter.notes !== input.notes
  )) throw new Error("CONFLICT");
  const replayed = existing.status === "CLOSED" && Boolean(previousMoveOut);
  if (existing.status === "CLOSED" && !replayed) throw new Error("CONFLICT");

  if (!replayed) {
    const policy = await db.configurationProfile.findFirst({ where: { organisationId: scope.organisationId, facilityId: existing.facilityId, domain: "PROGRAM_DEFAULTS", name: "Default", status: "READY" }, select: { config: true } });
    assertMoveOutDatePolicy(policy?.config, input.movedOutAt);
    const activeBiometrics = await db.biometricEnrollment.findMany({
      where: { occupancy: { tenancyId: existing.id }, status: "ACTIVE" },
      select: { id: true },
    });
    for (const enrollment of activeBiometrics)
      await revokeBiometricAccess(scope, enrollment.id);
  }

  const result = replayed ? { entity: existing, releasedUnits: [] as { unitId: string; status: string }[] } : await db.$transaction(async (tx) => {
    const tenancy = await tx.tenancy.findFirst({
      where: {
        id: input.tenancyId,
        facility: facilityWhere(scope),
        status: { in: ["ACTIVE", "NOTICE_GIVEN"] },
      },
      include: {
        occupancies: { where: { status: { in: ["ACTIVE", "NOTICE_GIVEN"] } } },
      },
    });
    if (!tenancy) throw new Error("NOT_FOUND");
    const closedOccupancies = await tx.occupancy.updateMany({
      where: {
        tenancyId: tenancy.id,
        status: { in: ["ACTIVE", "NOTICE_GIVEN"] },
      },
      data: {
        status: "MOVED_OUT",
        endDate: input.movedOutAt,
        accessState: "REVOKED",
      },
    });
    if (closedOccupancies.count !== tenancy.occupancies.length)
      throw new Error("CONFLICT");
    const releasedUnits: { unitId: string; status: string }[] = [];
    for (const occupancy of tenancy.occupancies) {
      const [occupied, maintenance, reservation] = await Promise.all([
        tx.occupancy.count({ where: { unitId: occupancy.unitId, status: { in: ["PENDING", "ACTIVE", "TRANSFERRING", "NOTICE_GIVEN"] } } }),
        tx.maintenanceRequest.count({ where: { unitId: occupancy.unitId, status: { in: ["OPEN", "SCHEDULED", "IN_PROGRESS", "BLOCKED"] } } }),
        tx.reservation.count({ where: { unitId: occupancy.unitId, status: "ACTIVE" } }),
      ]);
      const status = occupied ? "OCCUPIED" : maintenance ? "SERVICE" : reservation ? "RESERVED" : "AVAILABLE";
      await tx.unit.update({ where: { id: occupancy.unitId }, data: { status } });
      releasedUnits.push({ unitId: occupancy.unitId, status });
    }
    const entity = await tx.tenancy.update({
      where: { id: tenancy.id },
      data: { status: "CLOSED", endDate: input.movedOutAt },
    });
    if (input.finalCharge > 0) {
      await tx.ledgerEntry.create({
        data: {
          accountId: tenancy.accountId,
          type: "CHARGE",
          amount: input.finalCharge,
          description: "Final move-out charge",
          effectiveAt: input.movedOutAt,
          externalRef: `move-out:${tenancy.id}:${input.idempotencyKey}:charge`,
          createdById: scope.userId,
          metadata: { moveOutIdempotencyKey: input.idempotencyKey, notes: input.notes },
        },
      });
      await tx.account.update({
        where: { id: tenancy.accountId },
        data: { balance: { increment: input.finalCharge } },
      });
    }
    if (input.depositAction === "APPLY_TO_BALANCE") {
      await tx.ledgerEntry.create({ data: {
        accountId: tenancy.accountId,
        type: "CREDIT",
        amount: input.depositAmount,
        description: "Move-out deposit applied to account balance",
        effectiveAt: input.movedOutAt,
        externalRef: `move-out:${tenancy.id}:${input.idempotencyKey}:deposit-credit`,
        createdById: scope.userId,
        metadata: { moveOutIdempotencyKey: input.idempotencyKey },
      } });
      await tx.account.update({ where: { id: tenancy.accountId }, data: { balance: { decrement: input.depositAmount } } });
    }
    if (input.depositAction === "REFUND_DUE") {
      await tx.task.create({ data: {
        organisationId: scope.organisationId,
        facilityId: tenancy.facilityId,
        customerId: tenancy.customerId,
        createdById: scope.userId,
        title: "Process move-out deposit refund",
        description: `Refund R${input.depositAmount.toFixed(2)} after final account and unit-condition approval. Move-out reference: ${input.idempotencyKey}`,
        priority: "HIGH",
        dueAt: input.movedOutAt,
      } });
    }
    await tx.insuranceEnrollment.updateMany({
      where: { tenancyId: tenancy.id, status: { notIn: ["ENDED", "CANCELLED"] } },
      data: { status: "ENDED", endedAt: input.movedOutAt },
    });
    await audit(
      tx,
      scope,
      "tenancy.moved_out",
      "Tenancy",
      entity.id,
      tenancy.facilityId,
      {
        tenancyStatus: tenancy.status,
        occupancies: tenancy.occupancies.map((occupancy) => ({ occupancyId: occupancy.id, unitId: occupancy.unitId, status: occupancy.status, accessState: occupancy.accessState })),
      },
      {
        idempotencyKey: input.idempotencyKey,
        tenancyStatus: "CLOSED",
        movedOutAt: input.movedOutAt.toISOString(),
        finalCharge: input.finalCharge,
        depositAction: input.depositAction,
        depositAmount: input.depositAmount,
        notes: input.notes,
        units: releasedUnits,
        accessState: "REVOKED",
      },
    );
    return { entity, releasedUnits };
  });
  try { await reconcileCustomerAndCompanyPeople(scope, existing.customerId, existing.facilityId); }
  catch (error) {
    await db.auditEvent.create({ data: { organisationId: scope.organisationId, facilityId: existing.facilityId, actorId: scope.userId, action: "hikcentral_face.access_reconcile_failed", entityType: "Tenancy", entityId: existing.id, after: { customerId: existing.customerId, code: error instanceof Error ? error.message : "UNKNOWN" } } });
  }
  const notification = await db.tenancy.findUnique({
    where: { id: result.entity.id },
    include: {
      customer: true,
      facility: true,
      occupancies: {
        include: { unit: true },
        orderBy: { updatedAt: "desc" },
        take: 1,
      },
    },
  });
  if (notification?.customer.phone)
    await sendWhatsAppTemplate({
      organisationId: scope.organisationId,
      facilityId: notification.facilityId,
      customerId: notification.customerId,
      recipient: notification.customer.phone,
      consent: notification.customer.communicationConsent,
      messageType: "MOVE_OUT_CONFIRMATION",
      idempotencyKey: `move-out:${result.entity.id}:${input.idempotencyKey}:WHATSAPP`,
      variables: {
        "1":
          notification.customer.firstName ||
          notification.customer.companyName ||
          "customer",
        "2": notification.occupancies[0]?.unit.number || "",
        "3": notification.facility.name,
        "4": formatSouthAfricaDate(input.movedOutAt),
      },
    });
  return { tenancy: result.entity, releasedUnits: result.releasedUnits, replayed };
}
