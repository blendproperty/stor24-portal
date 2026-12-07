import { createRoutedLead } from './lead-assignment';
import {recordEnquiryLocation} from "./enquiry-location";
import { activeWalkIn } from "./walk-in-service";
import { walkInUsable } from "./walk-in-policy";
import {newPublicInitialRent,publicInitialRent,publicCheckoutTotal} from "./public-initial-rent";
import { unitSupportsProduct } from "@/lib/product-line";
import { releaseLeadBookingStage } from "@/lib/lead-booking-stage";
import { newIdentityAccess } from "@/lib/identity-document-security";
import type { Prisma } from "@/generated/prisma/client";
import { requireOperationalUnit } from "@/lib/floor-availability-service";
import { db } from "@/lib/db";
import { welcomeTenantWhenReady } from "@/lib/tenant-welcome-email";
import {
  createPublicReference,
  confirmedPublicHoldExpiry,
  publicReservationVerificationEnabled,
  publicViewingWindowHours,
  reservationHoldHours,
  type PublicReservationInput,
} from "@/lib/public-booking-contract";
import { notifyReservationConfirmed, notifyViewingBooked } from "@/lib/notifications";
import { createHash, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { lockCustomerContact } from "./customer-contact-lock";
import { TwilioSmsProvider, TwilioWhatsAppProvider, normalizeTwilioRecipient } from "@/lib/integrations/twilio-provider";
import { emailProvider, stor24EmailVerificationHtml } from "@/lib/email";
import {preparePublicVerificationCode} from "./public-verification-renewal";
import { privacyHash, rateLimit } from "@/lib/request-security";
import { bookingPreferenceRecord } from "@/lib/privacy-preferences";

export class PublicBookingError extends Error {
  constructor(
    public readonly code: "WALK_IN_UNAVAILABLE" | "FACILITY_NOT_FOUND" | "UNIT_UNAVAILABLE" | "IDEMPOTENCY_CONFLICT" | "VIEWING_SLOT_UNAVAILABLE",
    public readonly status: 404 | 409 | 410 | 422,
  ) {
    super(code);
  }
}

function reservationResult(reservation: {
  publicReference: string | null;
  status: string;
  holdExpiresAt: Date | null;
  journey: string;
  viewingAt: Date | null;
  quotedRate: { toString(): string };
  initialRentSnapshot?:unknown;
  intendedMoveIn?:Date|null;
  unit: { number: string; unitType: { name: string; areaSqMetres: { toString(): string } | null } };
  facility: { name: string; publicSlug: string | null };
  packageSelection?: { packageName: string; priceSnapshot: { toString(): string }; status: string } | null;
}) {
  return {
    reference: reservation.publicReference,
    status: reservation.status,
    holdExpiresAt: reservation.holdExpiresAt?.toISOString() ?? null,
    journey: reservation.journey,
    viewingAt: reservation.viewingAt?.toISOString() ?? null,
    initialRent: publicInitialRent(reservation),
    checkoutTotalZar: reservation.journey === "RENTAL" ? publicCheckoutTotal(reservation) : null,
    quotedMonthlyRateZar: Number(reservation.quotedRate.toString()),
    facility: { name: reservation.facility.name, slug: reservation.facility.publicSlug },
    package: reservation.packageSelection ? { name: reservation.packageSelection.packageName, priceZar: Number(reservation.packageSelection.priceSnapshot.toString()), status: reservation.packageSelection.status } : null,
    unit: {
      number: reservation.unit.number,
      type: reservation.unit.unitType.name,
      areaSqMetres: reservation.unit.unitType.areaSqMetres
        ? Number(reservation.unit.unitType.areaSqMetres.toString())
        : null,
    },
  };
}

const reservationInclude = {
  facility: { select: { name: true, publicSlug: true } },
  unit: { select: { number: true, unitType: { select: { name: true, areaSqMetres: true } } } },
  packageSelection: { select: { packageName: true, priceSnapshot: true, status: true } },
} satisfies Prisma.ReservationInclude;

export function verificationHash(reservationId: string, code: string) {
  return createHash("sha256").update(`${process.env.PUBLIC_BOOKING_API_KEY}:${reservationId}:${code}`).digest("hex");
}

export function emailVerificationHash(reservationId: string, code: string) {
  return createHash("sha256").update(`${process.env.PUBLIC_BOOKING_API_KEY}:${reservationId}:email:${code}`).digest("hex");
}

const verificationWindowMs = 10 * 60 * 1000;

function localViewingParts(value: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-ZA", {
    timeZone, weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(value);
  return Object.fromEntries(parts.map((part) => [part.type, part.value])) as Record<string, string>;
}

function viewingSlotAllowed(viewingAt: Date, timeZone: string, rawConfig: unknown, now = new Date()) {
  if (viewingAt.getTime() < now.getTime() + 30 * 60_000) return false;
  const bookingHorizonHours = Math.max(publicViewingWindowHours(), 72);
  if (viewingAt.getTime() > now.getTime() + bookingHorizonHours * 3_600_000) return false;
  const config = rawConfig && typeof rawConfig === "object" && !Array.isArray(rawConfig) ? rawConfig as Record<string, unknown> : {};
  const parts = localViewingParts(viewingAt, timeZone);
  const period = parts.weekday === "Saturday" ? "Saturday" : parts.weekday === "Sunday" ? "Sunday" : "Weekday";
  const defaults = period === "Weekday" ? ["08:00", "17:00"] : period === "Saturday" ? ["09:00", "12:00"] : ["", ""];
  const closed = typeof config[`office${period}Closed`] === "boolean" ? config[`office${period}Closed`] : period === "Sunday";
  const start = typeof config[`office${period}Start`] === "string" ? config[`office${period}Start`] as string : defaults[0];
  const end = typeof config[`office${period}End`] === "string" ? config[`office${period}End`] as string : defaults[1];
  const time = `${parts.hour}:${parts.minute}`;
  return !closed && Boolean(start && end) && time >= start && time < end;
}

async function notifyPublicReservation(input: {
  organisationId: string; facilityId: string; customerId: string; idempotencyKey: string;
  consent: { email: boolean; sms: boolean; phone: boolean; whatsapp?: boolean };
  to: { email: string; phone: string }; allowWhatsappWhenAutomationDisabled?: boolean;
  journey: string; firstName: string; facilityName: string; unitNumber: string;
  monthlyRateZar: string; holdExpiresAt: string; intendedMoveIn: Date | null; viewingAt: Date | null; reference: string;
}) {
  if (input.journey === "VIEWING" && input.viewingAt) {
    return notifyViewingBooked({ ...input, variables: {
      firstName: input.firstName, facilityName: input.facilityName, unitNumber: input.unitNumber,
      monthlyRateZar: input.monthlyRateZar,
      viewingAt: input.viewingAt.toLocaleString("en-ZA", { dateStyle: "long", timeStyle: "short", timeZone: "Africa/Johannesburg" }),
      holdExpiresAt: new Date(input.holdExpiresAt).toLocaleString("en-ZA", { dateStyle: "long", timeStyle: "short", timeZone: "Africa/Johannesburg" }),
      reference: input.reference,
    } });
  }
  return notifyReservationConfirmed({ ...input, variables: {
    firstName: input.firstName, facilityName: input.facilityName, unitNumber: input.unitNumber,
    monthlyRateZar: input.monthlyRateZar, holdExpiresAt: input.holdExpiresAt,
    intendedMoveIn: input.intendedMoveIn ? input.intendedMoveIn.toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Johannesburg" }) : "To be confirmed",
    reference: input.reference,
  } });
}

export async function deliverVerificationCode(input: { code: string; phone: string; organisationId: string; facilityId: string; idempotencyKey: string }) {
  const context = { organisationId: input.organisationId, facilityId: input.facilityId, idempotencyKey: input.idempotencyKey };
  const contentSid = process.env.TWILIO_WHATSAPP_VERIFICATION_SID ?? "";
  if (contentSid) {
    const whatsApp = await new TwilioWhatsAppProvider().sendTemplate(input.phone, contentSid, { "1": input.code }, context);
    if (whatsApp.ok) return { ok: true as const, channel: "WHATSAPP" as const };
  }
  const sms = await new TwilioSmsProvider().send(
    { recipient: input.phone, body: `Stor24 verification code: ${input.code}. It expires in 10 minutes. Do not share this code.` },
    context,
  );
  return sms.ok ? { ok: true as const, channel: "SMS" as const } : { ok: false as const };
}

export async function deliverEmailVerificationCode(input: { code: string; email: string; organisationId: string; facilityId: string; customerId: string; idempotencyKey: string }) {
  const subject = "Your Stor24 email verification code";
  const text = `Your Stor24 verification code is ${input.code}. It expires in 10 minutes. Do not share this code.`;
  try {
    await emailProvider().send({ to: input.email, dlp: { organisationId: input.organisationId, facilityId: input.facilityId, resourceId: input.customerId, approvedRecipient: input.email }, subject, text, html: stor24EmailVerificationHtml(input.code) });
    await db.communicationLog.upsert({
      where: { idempotencyKey: input.idempotencyKey },
      create: { organisationId: input.organisationId, facilityId: input.facilityId, customerId: input.customerId, channel: "EMAIL", messageType: "EMAIL_VERIFICATION", recipientHash: privacyHash(input.email), provider: process.env.EMAIL_PROVIDER ?? "configured", status: "SUCCEEDED", idempotencyKey: input.idempotencyKey, sentAt: new Date() },
      update: { status: "SUCCEEDED", failureCode: null, failureMessage: null, sentAt: new Date(), failedAt: null },
    });
    return { ok: true as const };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Email send failed.";
    await db.communicationLog.upsert({
      where: { idempotencyKey: input.idempotencyKey },
      create: { organisationId: input.organisationId, facilityId: input.facilityId, customerId: input.customerId, channel: "EMAIL", messageType: "EMAIL_VERIFICATION", recipientHash: privacyHash(input.email), provider: process.env.EMAIL_PROVIDER ?? "disabled", status: "FAILED", idempotencyKey: input.idempotencyKey, failureCode: "SEND_FAILED", failureMessage: message, failedAt: new Date() },
      update: { status: "FAILED", failureCode: "SEND_FAILED", failureMessage: message, failedAt: new Date() },
    });
    return { ok: false as const };
  }
}

export async function releaseExpiredPublicReservations(now = new Date()) {
  // Signing commits the booking beyond its original shopping hold. Staff must
  // resolve signed bookings explicitly, including any payment reconciliation.
  const expirable = {
    status: "ACTIVE", source: { in: ["PUBLIC_WEBSITE", "PUBLIC_VIEWING", "PUBLIC_WALK_IN"] },
    holdExpiresAt: { lte: now }, publicLease: { isNot: { status: "SIGNED" } },
  } satisfies Prisma.ReservationWhereInput;
  const expired = await db.reservation.findMany({
    where: expirable,
    select: { id: true, unitId: true },
    take: 100,
  });
  let released = 0;
  for (const item of expired) {
    released += await db.$transaction(async (tx) => {
      // Same unit-before-reservation order as staff handover. Re-read after
      // waiting: a signature or another expiry worker may have committed.
      await tx.$queryRaw`SELECT "id" FROM "Unit" WHERE "id" = ${item.unitId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "Reservation" WHERE "id" = ${item.id} FOR UPDATE`;
      const current = await tx.reservation.findFirst({ where: { id: item.id, ...expirable }, include: { packageSelection: true, customer: { select: { organisationId: true } } } });
      if (!current) return 0;
      const cancelled = await tx.reservation.updateMany({ where: { id: item.id, ...expirable }, data: { status: "CANCELLED", verificationCodeHash: null, verificationExpiresAt: null } });
      if (cancelled.count === 1) {
        const occupied = await tx.occupancy.count({ where: { unitId: item.unitId, status: { in: ["PENDING", "ACTIVE", "NOTICE_GIVEN", "TRANSFERRING"] } } });
        const held = await tx.reservation.count({ where: { unitId: item.unitId, status: "ACTIVE" } });
        const maintenance = await tx.maintenanceRequest.count({ where: { unitId: item.unitId, status: { in: ["OPEN", "SCHEDULED", "IN_PROGRESS", "BLOCKED"] } } });
        await tx.unit.updateMany({ where: { id: item.unitId, status: "RESERVED" }, data: { status: occupied ? "OCCUPIED" : maintenance ? "SERVICE" : held ? "RESERVED" : "AVAILABLE" } });
        if (current.packageSelection?.status === "RESERVED") {
          const lines = current.packageSelection.itemsSnapshot as Array<{ productId: string; quantity: number }>;
          for (const line of lines) await tx.product.update({ where: { id: line.productId }, data: { quantityReserved: { decrement: line.quantity } } });
          await tx.reservationPackage.update({ where: { id: current.packageSelection.id }, data: { status: "RELEASED", releasedAt: now } });
        }
        await releaseLeadBookingStage(tx, { leadId: current.leadId, facilityId: current.facilityId, organisationId: current.customer.organisationId, reservationId: current.id });
        await tx.auditEvent.create({ data: { organisationId: current.customer.organisationId, facilityId: current.facilityId, action: "public_reservation.hold_expired", entityType: "Reservation", entityId: current.id, after: { unitId: current.unitId, expiredAt: now.toISOString() } } });
      }
      return cancelled.count;
    });
  }
  return released;
}

export async function createPublicReservation(input: PublicReservationInput, ipHash: string) {
  await releaseExpiredPublicReservations();
  const walkIn = input.walkInToken ? await activeWalkIn(input.walkInToken) : null;
  if (walkIn && walkIn.facility.publicSlug !== input.facilitySlug) throw new PublicBookingError("WALK_IN_UNAVAILABLE", 410);
  const verificationEnabled = publicReservationVerificationEnabled();
  const existing = await db.reservation.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    include: reservationInclude,
  });
  if (existing) {
    if (walkIn && (walkIn.reservationId !== existing.id || existing.status !== "ACTIVE")) throw new PublicBookingError("WALK_IN_UNAVAILABLE", 410);
    if (existing.facility.publicSlug !== input.facilitySlug || existing.productLine !== (input.productLine ?? "STORAGE") || existing.unitId !== input.unitId)
      throw new PublicBookingError("IDEMPOTENCY_CONFLICT", 409);
    return {
      ...reservationResult(existing),
      verificationRequired: Boolean(existing.verificationCodeHash && !existing.contactVerifiedAt),
      verificationExpiresAt: existing.verificationExpiresAt?.toISOString() ?? null,
    };
  }

  const facility = await db.facility.findFirst({
    where: { publicSlug: input.facilitySlug, publicBookingEnabled: true, active: true },
    select: {
      id: true, organisationId: true, name: true, timezone: true,
      configurationProfiles: { where: { domain: "STORE_INFORMATION", name: "Default", status: "READY" }, select: { organisationId: true, config: true } },
    },
  });
  if (!facility) throw new PublicBookingError("FACILITY_NOT_FOUND", 404);
  if (input.journey === "VIEWING" && (!input.viewingAt || !viewingSlotAllowed(input.viewingAt, facility.timezone, facility.configurationProfiles.find(profile => profile.organisationId === facility.organisationId)?.config))) {
    throw new PublicBookingError("VIEWING_SLOT_UNAVAILABLE", 422);
  }
  const verificationCode = verificationEnabled ? randomInt(0, 1_000_000).toString().padStart(6, "0") : "";

  try {
    const reservation = await db.$transaction(async (tx) => {
      if (walkIn) {
        await tx.$queryRaw`SELECT "id" FROM "WalkInVisit" WHERE "id" = ${walkIn.id} FOR UPDATE`;
        const current = await tx.walkInVisit.findUnique({ where: { id: walkIn.id }, include: { facility: true, createdBy: true } });
        if (!walkInUsable(current) || !current || current.reservationId || current.facilityId !== facility.id || current.organisationId !== facility.organisationId)
          throw new PublicBookingError("WALK_IN_UNAVAILABLE", 410);
      }
      try { await requireOperationalUnit(tx, facility.id, input.unitId); } catch (error) {
        if (error instanceof Error && ["FLOOR_NOT_OPERATIONAL", "UNIT_UNAVAILABLE"].includes(error.message)) throw new PublicBookingError("UNIT_UNAVAILABLE", 409);
        throw error;
      }
      const unit = await tx.unit.findFirst({
        where: { id: input.unitId, facilityId: facility.id },
        include: { unitType: true, mapElements: { select: { map: { select: { name: true } } } } },
      });
      if (!unit || unit.status !== "AVAILABLE" || !unitSupportsProduct(unit, input.productLine ?? "STORAGE"))
        throw new PublicBookingError("UNIT_UNAVAILABLE", 409);

      const claimed = await tx.unit.updateMany({
        where: { id: unit.id, facilityId: facility.id, status: "AVAILABLE" },
        data: { status: "RESERVED" },
      });
      if (claimed.count !== 1) throw new PublicBookingError("UNIT_UNAVAILABLE", 409);

      const selectedPackage = input.storagePackageId ? await tx.storagePackage.findFirst({
        where: { id: input.storagePackageId, facilityId: facility.id, active: true },
        include: { items: { include: { product: true } } },
      }) : null;
      if (input.storagePackageId && !selectedPackage) throw new PublicBookingError("UNIT_UNAVAILABLE", 409);
      if (selectedPackage && selectedPackage.items.some((item) => item.product.quantityOnHand - item.product.quantityReserved < item.quantity)) {
        throw new PublicBookingError("UNIT_UNAVAILABLE", 409);
      }
      const customQuantities = new Map(input.customPackageItems?.map((item) => [item.productId, item.quantity]) ?? []);
      if (customQuantities.size !== (input.customPackageItems?.length ?? 0)) throw new PublicBookingError("UNIT_UNAVAILABLE", 409);
      const customProducts = customQuantities.size ? await tx.product.findMany({ where: { id: { in: [...customQuantities.keys()] }, facilityId: facility.id, active: true } }) : [];
      if (customProducts.length !== customQuantities.size || customProducts.some((product) => product.quantityOnHand - product.quantityReserved < (customQuantities.get(product.id) ?? 0))) {
        throw new PublicBookingError("UNIT_UNAVAILABLE", 409);
      }

      const source = walkIn ? "PUBLIC_WALK_IN" : input.journey === "VIEWING" ? "PUBLIC_VIEWING" : "PUBLIC_WEBSITE";
      const consent = bookingPreferenceRecord(input.communicationConsent, input.privacyNoticeVersion, source);
      let customer = verificationEnabled ? null : await tx.customer.findFirst({ where: { organisationId: facility.organisationId, email: { equals: input.email, mode: "insensitive" } }, orderBy: { updatedAt: "desc" } });
      if (!customer) customer = await tx.customer.create({ data: { organisationId: facility.organisationId, type: input.productLine === "MICRO_WAREHOUSE" ? "BUSINESS" : "INDIVIDUAL", companyName: input.businessDetails?.companyName, taxNumber: input.businessDetails?.taxNumber, firstName: input.firstName, lastName: input.lastName, email: input.email, phone: normalizeTwilioRecipient(input.phone) ?? input.phone, communicationConsent: consent } });

      const { lead } = await createRoutedLead(tx, facility.organisationId, {
        enquiryLocation: recordEnquiryLocation(input.enquiryLocation,"PUBLIC_SELF_REPORTED"),
        facilityId: facility.id,
        productLine: input.productLine ?? "STORAGE",
        businessDetails: input.businessDetails,
        customerId: customer.id,
        desiredUnitTypeId: unit.unitTypeId,
        assignedToId: walkIn?.createdById,
        stage: input.journey === "VIEWING" ? "VIEWING_BOOKED" : "RESERVED",
        source,
        expectedMoveIn: input.intendedMoveIn,
        notes: input.websitePath ? `Website path: ${input.websitePath}` : undefined,
      });
      if (input.attribution) await tx.auditEvent.create({ data: {
        organisationId: facility.organisationId, facilityId: facility.id,
        action: "lead.attribution.captured", entityType: "Lead", entityId: lead.id,
        after: { attribution: input.attribution },
      } });
      const holdExpiresAt = new Date(Date.now() + (verificationEnabled ? verificationWindowMs : reservationHoldHours() * 60 * 60 * 1000));
      const created = await tx.reservation.create({
        data: {
          facilityId: facility.id,
          productLine: input.productLine ?? "STORAGE",
          businessDetails: input.businessDetails,
          customerId: customer.id,
          leadId: lead.id,
          unitId: unit.id,
          quotedRate: unit.monthlyRate,
          initialRentSnapshot: input.journey === "RENTAL" && input.intendedMoveIn ? newPublicInitialRent(Number(unit.monthlyRate), input.intendedMoveIn) : undefined,
          journey: input.journey,
          holdExpiresAt,
          intendedMoveIn: input.intendedMoveIn,
          rentalPlan: input.journey === "RENTAL" ? { version: 1, expectedDuration: input.expectedRentalDuration ?? "UNSURE", futurePaymentMethod: null } : undefined,
          viewingAt: input.viewingAt,
          verificationExpiresAt: verificationEnabled ? holdExpiresAt : null,
          verificationCodeHash: verificationEnabled ? "PENDING" : null,
          publicReference: createPublicReference(),
          idempotencyKey: input.idempotencyKey,
          source,
        },
        include: reservationInclude,
      });
      if (walkIn) await tx.walkInVisit.update({ where: { id: walkIn.id }, data: { reservationId: created.id, status: "IN_PROGRESS" } });
      if (selectedPackage) {
        const itemSnapshot = selectedPackage.items.map((item) => ({ productId: item.productId, sku: item.product.sku, name: item.product.name, quantity: item.quantity, unitPriceZar: Number(item.product.sellingPrice) }));
        for (const item of selectedPackage.items) await tx.product.update({ where: { id: item.productId }, data: { quantityReserved: { increment: item.quantity } } });
        await tx.reservationPackage.create({ data: { reservationId: created.id, storagePackageId: selectedPackage.id, packageCode: selectedPackage.code, packageName: selectedPackage.name, priceSnapshot: selectedPackage.sellingPrice, itemsSnapshot: itemSnapshot } });
      } else if (customProducts.length) {
        const itemSnapshot = customProducts.map((product) => ({ productId: product.id, sku: product.sku, name: product.name, quantity: customQuantities.get(product.id) ?? 0, unitPriceZar: Number(product.sellingPrice) }));
        const priceSnapshot = itemSnapshot.reduce((total, item) => total + item.quantity * item.unitPriceZar, 0);
        for (const product of customProducts) await tx.product.update({ where: { id: product.id }, data: { quantityReserved: { increment: customQuantities.get(product.id) ?? 0 } } });
        await tx.reservationPackage.create({ data: { reservationId: created.id, storagePackageId: null, packageCode: "CUSTOM", packageName: "My custom package", priceSnapshot, itemsSnapshot: itemSnapshot } });
      }
      if (verificationEnabled) await tx.reservation.update({ where: { id: created.id }, data: { verificationCodeHash: verificationHash(created.id, verificationCode) } });
      await tx.auditEvent.create({
        data: {
          organisationId: facility.organisationId,
          facilityId: facility.id,
          action: "public_reservation.created",
          entityType: "Reservation",
          entityId: created.id,
          requestId: input.idempotencyKey,
          ipHash,
          after: {
            source,
            unitId: unit.id,
            leadId: lead.id,
            ...(lead.enquiryLocation?{enquiryLocation:lead.enquiryLocation}:{}),
            communicationPreferences: consent,
            holdExpiresAt: holdExpiresAt.toISOString(),
          },
        },
      });
      const complete = selectedPackage || customProducts.length
        ? await tx.reservation.findUniqueOrThrow({ where: { id: created.id }, include: reservationInclude })
        : created;
      return { created: complete, customerId: customer.id };
    });

    const { created, customerId } = reservation;

    if (!verificationEnabled) {
      await notifyPublicReservation({ organisationId: facility.organisationId, facilityId: facility.id, customerId, idempotencyKey: input.idempotencyKey, consent: input.communicationConsent, to: { email: input.email, phone: input.phone }, journey: created.journey, firstName: input.firstName, facilityName: created.facility.name, unitNumber: created.unit.number, monthlyRateZar: created.quotedRate.toString(), holdExpiresAt: created.holdExpiresAt?.toISOString() ?? "", intendedMoveIn: created.intendedMoveIn, viewingAt: created.viewingAt, reference: created.publicReference ?? "" });
      return { ...reservationResult(created), verificationRequired: false, newlyCreatedForMeasurement:true };
    }
    const otp = await deliverVerificationCode({ code: verificationCode, phone: input.phone, organisationId: facility.organisationId, facilityId: facility.id, idempotencyKey: `${input.idempotencyKey}:VERIFY` });
    if (!otp.ok) {
      await db.$transaction(async (tx) => {
        await tx.reservation.update({ where: { id: created.id }, data: { status: "CANCELLED" } });
        await tx.unit.update({ where: { id: input.unitId }, data: { status: "AVAILABLE" } });
        const selection = await tx.reservationPackage.findUnique({ where: { reservationId: created.id } });
        if (selection?.status === "RESERVED") {
          for (const line of selection.itemsSnapshot as Array<{ productId: string; quantity: number }>) {
            await tx.product.update({ where: { id: line.productId }, data: { quantityReserved: { decrement: line.quantity } } });
          }
          await tx.reservationPackage.update({ where: { id: selection.id }, data: { status: "RELEASED", releasedAt: new Date() } });
        }
      });
      throw new Error("OTP_DELIVERY_FAILED");
    }
    if (input.whatsappBookingReminder && otp.channel === "WHATSAPP" && input.facilitySlug === "midpoint" &&
        !walkIn && input.journey === "RENTAL" && (input.productLine ?? "STORAGE") === "STORAGE") {
      await db.reservation.updateMany({
        where: { id: created.id, status: "ACTIVE", contactVerifiedAt: null,
          verificationCodeHash: verificationHash(created.id, verificationCode) },
        data: { whatsappReminderConsentAt: new Date() },
      });
    }
    await db.auditEvent.create({ data: { organisationId: facility.organisationId, facilityId: facility.id, action: "public_reservation.verification_sent", entityType: "Reservation", entityId: created.id, requestId: input.idempotencyKey, after: { channel: otp.channel, expiresAt: created.verificationExpiresAt?.toISOString() } } });
    return { ...reservationResult(created), newlyCreatedForMeasurement:true, verificationRequired: true, verificationChannel: otp.channel, verificationExpiresAt: created.verificationExpiresAt?.toISOString() ?? null };
  } catch (error) {
    if (error instanceof PublicBookingError) throw error;
    if ((error as { code?: string }).code === "P2002") {
      const duplicate = await db.reservation.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        include: reservationInclude,
      });
      if (duplicate && duplicate.facility.publicSlug === input.facilitySlug)
        return reservationResult(duplicate);
      throw new PublicBookingError("IDEMPOTENCY_CONFLICT", 409);
    }
    throw error;
  }
}

export async function verifyPublicReservation(reference: string, code: string) {
  if (!publicReservationVerificationEnabled()) return { ok: false as const, code: "DISABLED" };
  const reservation = await db.reservation.findUnique({ where: { publicReference: reference }, include: { ...reservationInclude, customer: true } });
  if (!reservation || reservation.status !== "ACTIVE" || reservation.contactVerifiedAt) return { ok: false as const, code: "NOT_FOUND" };
  if (!reservation.verificationExpiresAt || reservation.verificationExpiresAt < new Date() || reservation.verificationAttempts >= 5) return { ok: false as const, code: "EXPIRED" };
  const attempt = await db.reservation.updateMany({ where: { id: reservation.id, status: "ACTIVE", contactVerifiedAt: null, verificationCodeHash: reservation.verificationCodeHash, verificationExpiresAt: { gt: new Date() }, verificationAttempts: { lt: 5 } }, data: { verificationAttempts: { increment: 1 } } });
  if (attempt.count !== 1) return { ok: false as const, code: "EXPIRED" };
  const expected = Buffer.from(reservation.verificationCodeHash ?? "", "hex");
  const actual = Buffer.from(verificationHash(reservation.id, code), "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { ok: false as const, code: "INVALID_CODE" };
  }
  const verifiedAt = new Date();
  const identityAccess = newIdentityAccess();
  const holdExpiresAt = confirmedPublicHoldExpiry(verifiedAt, reservation.journey, reservation.viewingAt);
  const updated = await db.$transaction(async (tx) => {
    await lockCustomerContact(tx, reservation.customerId);
    const consumed = await tx.reservation.updateMany({ where: { id: reservation.id, contactVerifiedAt: null, verificationCodeHash: reservation.verificationCodeHash, verificationExpiresAt: { gt: verifiedAt } }, data: { verificationCodeHash: null } });
    if (consumed.count !== 1) throw new Error("VERIFICATION_EXPIRED");
    const item = await tx.reservation.update({ where: { id: reservation.id }, data: { contactVerifiedAt: verifiedAt, holdExpiresAt, verificationCodeHash: null, verificationExpiresAt: null, identityAccessHash: identityAccess.identityAccessHash, identityAccessExpiresAt: identityAccess.identityAccessExpiresAt }, include: reservationInclude });
    await tx.customer.update({ where: { id: reservation.customerId }, data: { phoneVerifiedAt: verifiedAt } });
    await tx.auditEvent.create({ data: { organisationId: reservation.customer.organisationId, facilityId: reservation.facilityId, action: "public_reservation.contact_verified", entityType: "Reservation", entityId: reservation.id, requestId: reservation.idempotencyKey, after: { verifiedAt: verifiedAt.toISOString(), holdExpiresAt: holdExpiresAt.toISOString() } } });
    return item;
  });
  await notifyPublicReservation({ organisationId: reservation.customer.organisationId, facilityId: reservation.facilityId, customerId: reservation.customerId, idempotencyKey: reservation.idempotencyKey ?? reservation.id, consent: reservation.customer.communicationConsent as { email: boolean; sms: boolean; phone: boolean; whatsapp?: boolean }, to: { email: reservation.customer.email ?? "", phone: reservation.customer.phone ?? "" }, allowWhatsappWhenAutomationDisabled: true, journey: reservation.journey, firstName: reservation.customer.firstName ?? "customer", facilityName: reservation.facility.name, unitNumber: reservation.unit.number, monthlyRateZar: reservation.quotedRate.toString(), holdExpiresAt: holdExpiresAt.toISOString(), intendedMoveIn: reservation.intendedMoveIn, viewingAt: reservation.viewingAt, reference });
  return { ok: true as const, ...reservationResult(updated), identityAccessToken: identityAccess.token };
}

export async function resendPublicReservationVerification(reference: string, bookingKey?:string) {
  if (!publicReservationVerificationEnabled()) return { ok: false as const, code: "DISABLED" };
  const reservation = await db.reservation.findUnique({ where: { publicReference: reference }, include: { customer: true } });
  if (!reservation || reservation.contactVerifiedAt) return { ok: false as const, code: "NOT_FOUND" };
  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
  if(await rateLimit(`public-code-resend:${reservation.id}`,3,15*60_000))return {ok:false as const,code:"RATE_LIMITED"};
  const prepared=await preparePublicVerificationCode({id:reservation.id,hash:verificationHash(reservation.id,code),channel:"MOBILE",bookingKey});
  if(!prepared.ok)return prepared;
  const verificationExpiresAt=prepared.verificationExpiresAt;
  const result = await deliverVerificationCode({ code, phone: prepared.delivery.phone ?? "", organisationId: prepared.delivery.organisationId, facilityId: prepared.delivery.facilityId, idempotencyKey: `${reservation.idempotencyKey ?? reservation.id}:VERIFY:${randomUUID()}` });
  await db.auditEvent.create({ data: { organisationId: reservation.customer.organisationId, facilityId: reservation.facilityId, action: result.ok ? "public_reservation.verification_resent" : "public_reservation.verification_resend_failed", entityType: "Reservation", entityId: reservation.id, requestId: reservation.idempotencyKey, after: { channel: result.ok ? result.channel : null, expiresAt: verificationExpiresAt.toISOString() } } });
  return result.ok ? { ok: true as const, verificationChannel: result.channel, verificationExpiresAt: verificationExpiresAt.toISOString() } : { ok: false as const, code: "DELIVERY_FAILED" };
}

async function approvedStaffPriceEmail(reservation:{id:string;source:string},proposalId?:string){
  return ["INTERNAL","PUBLIC_VIEWING"].includes(reservation.source)&&Boolean(proposalId)&&Boolean(await db.reservationPriceAmendment.findFirst({where:{id:proposalId,reservationId:reservation.id,status:"APPROVED",expiresAt:{gt:new Date()},reviewedAt:{not:null}},select:{id:true}}));
}

export async function startPublicEmailVerification(reference: string, refreshIdentity = false, staffPriceId?:string, bookingKey?:string) {
  if (!publicReservationVerificationEnabled()) return { ok: false as const, code: "DISABLED" };
  const reservation = await db.reservation.findUnique({ where: { publicReference: reference }, include: { customer: true, publicLease: { select: { status: true } } } });
  if (!reservation || (!reservation.contactVerifiedAt&&!await approvedStaffPriceEmail(reservation,staffPriceId)) || (reservation.journey !== "RENTAL"&&!(reservation.journey==="VIEWING"&&await approvedStaffPriceEmail(reservation,staffPriceId))) || !reservation.customer.email) return { ok: false as const, code: "NOT_FOUND" };
  if (reservation.customer.emailVerifiedAt && !refreshIdentity) return reservation.status === "ACTIVE" && (reservation.publicLease?.status === "SIGNED" || Boolean(reservation.holdExpiresAt && reservation.holdExpiresAt > new Date())) ? { ok: true as const, alreadyVerified: true, verificationExpiresAt: null } : {ok:false as const,code:"RESERVATION_UNAVAILABLE"};
  if(await rateLimit(`public-email-resend:${reservation.id}`,5,15*60_000))return {ok:false as const,code:"RATE_LIMITED"};
  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
  const prepared=await preparePublicVerificationCode({id:reservation.id,hash:emailVerificationHash(reservation.id,code),channel:"EMAIL",bookingKey,allowStaffEmail:await approvedStaffPriceEmail(reservation,staffPriceId)});
  if(!prepared.ok)return prepared;
  const verificationExpiresAt=prepared.verificationExpiresAt;
  const attempt=randomUUID();
  const delivery = await deliverEmailVerificationCode({ code, email: prepared.delivery.email ?? "", organisationId: prepared.delivery.organisationId, facilityId: prepared.delivery.facilityId, customerId: prepared.delivery.customerId, idempotencyKey: `${reservation.idempotencyKey ?? reservation.id}:EMAIL_VERIFY:${attempt}` });
  await db.auditEvent.create({ data: { organisationId: reservation.customer.organisationId, facilityId: reservation.facilityId, action: delivery.ok ? "public_reservation.email_verification_sent" : "public_reservation.email_verification_failed", entityType: "Reservation", entityId: reservation.id, requestId: reservation.idempotencyKey, after: { expiresAt: verificationExpiresAt.toISOString() } } });
  if (!delivery.ok) return { ok: false as const, code: "DELIVERY_FAILED" };
  return { ok: true as const, alreadyVerified: false, verificationExpiresAt: verificationExpiresAt.toISOString() };
}

export async function verifyPublicReservationEmail(reference: string, code: string, staffPriceId?:string) {
  if (!publicReservationVerificationEnabled()) return { ok: false as const, code: "DISABLED" };
  const reservation = await db.reservation.findUnique({ where: { publicReference: reference }, include: { customer: true } });
  if (!reservation || (!reservation.contactVerifiedAt&&!await approvedStaffPriceEmail(reservation,staffPriceId))) return { ok: false as const, code: "NOT_FOUND" };
  if (!reservation.verificationExpiresAt || reservation.verificationExpiresAt < new Date() || reservation.verificationAttempts >= 10) return { ok: false as const, code: "EXPIRED" };
  const attempt = await db.reservation.updateMany({ where: { id: reservation.id, verificationCodeHash: reservation.verificationCodeHash, verificationExpiresAt: { gt: new Date() }, verificationAttempts: { lt: 10 } }, data: { verificationAttempts: { increment: 1 } } });
  if (attempt.count !== 1) return { ok: false as const, code: "EXPIRED" };
  const expected = Buffer.from(reservation.verificationCodeHash ?? "", "hex");
  const actual = Buffer.from(emailVerificationHash(reservation.id, code), "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { ok: false as const, code: "INVALID_CODE" };
  }
  const verifiedAt = new Date(), identityAccess = newIdentityAccess();
  // Consume exactly the verified challenge; concurrent retries cannot mint another grant.
  await db.$transaction(async tx => {
    await lockCustomerContact(tx, reservation.customerId);
    const consumed = await tx.reservation.updateMany({ where: { id: reservation.id, verificationCodeHash: reservation.verificationCodeHash, verificationExpiresAt: { gt: verifiedAt } }, data: { verificationCodeHash: null, verificationExpiresAt: null, identityAccessHash: identityAccess.identityAccessHash, identityAccessExpiresAt: identityAccess.identityAccessExpiresAt, ...(!reservation.contactVerifiedAt?{contactVerifiedAt:verifiedAt}:{}) } });
    if (consumed.count !== 1) throw new Error("VERIFICATION_EXPIRED");
    await tx.customer.update({ where: { id: reservation.customerId }, data: { emailVerifiedAt: verifiedAt } });
    await tx.auditEvent.create({ data: { organisationId: reservation.customer.organisationId, facilityId: reservation.facilityId, action: "public_reservation.email_verified", entityType: "Reservation", entityId: reservation.id, requestId: reservation.idempotencyKey, after: { verifiedAt: verifiedAt.toISOString(), ...(!reservation.contactVerifiedAt?{contactVerificationMethod:"EMAIL_FOR_APPROVED_STAFF_QUOTE",proposalId:staffPriceId!}:{}) } } });
  });
  await welcomeTenantWhenReady(reservation.customerId, reservation.customer.organisationId, { kind: "RESERVATION", id: reservation.id, facilityId: reservation.facilityId });
  return { ok: true as const, emailVerifiedAt: verifiedAt.toISOString(), identityAccessToken: identityAccess.token };
}
