import { db } from "@/lib/db";
import { bookingReminderToken } from "@/lib/booking-reminder-link";
import { guardDlpTransfer } from "@/lib/dlp-transfer-service";
import { normalizeTwilioRecipient } from "@/lib/integrations/twilio-provider";
import type { Prisma } from "@/generated/prisma/client";

const hour = 60 * 60 * 1000;

function readyBookings(organisationId: string, now: Date): Prisma.ReservationWhereInput {
  const cutoff = new Date(now.getTime() - hour);
  return {
    facility: { publicSlug: "midpoint", active: true, publicBookingEnabled: true, organisationId }, source: "PUBLIC_WEBSITE",
    productLine: "STORAGE", journey: "RENTAL", status: "ACTIVE",
    convertedTenancyId: null, whatsappReminderConsentAt: { not: null },
    whatsappReminderClaimedAt: null, publicReference: { not: null },
    customer: { phoneVerifiedAt: { not: null } },
    contactVerifiedAt: { lte: cutoff }, updatedAt: { lte: cutoff },
    holdExpiresAt: { gt: new Date(now.getTime() + 30 * 60 * 1000) },
    OR: [{ publicLease: null }, { publicLease: { status: "READY" } }],
    publicPaymentSessions: { none: {} },
  };
}

function whatChimpReminderBody(from: string, to: string, firstName: string, token: string) {
  return {
    from, to,
    template: {
      name: "stor24_continue_booking",
      language: "en",
      values: [firstName, token],
      buttons: [{ payload: "stor24_booking_reminder_stop", action: "unsubscribe" }],
    },
  };
}

export async function processBookingReminders(organisationId: string) {
  const apiKey = process.env.WHATCHIMP_STOR24_REMINDER_API_KEY;
  const channel = process.env.WHATCHIMP_STOR24_REMINDER_CHANNEL_ID;
  const linkKey = process.env.PUBLIC_BOOKING_API_KEY;
  const result = { attempted: 0, accepted: 0, review: 0 };
  if (process.env.WHATCHIMP_STOR24_BOOKING_REMINDERS_ENABLED !== "true") return result;
  if (!apiKey || !channel || !/^ch_[a-z0-9]+$/i.test(channel) || !linkKey || linkKey.length < 32)
    throw new Error("BOOKING_REMINDER_CONFIGURATION_REQUIRED");
  const bookings = await db.reservation.findMany({
    where: readyBookings(organisationId, new Date()),
    select: {
      id: true, facilityId: true, publicReference: true, holdExpiresAt: true,
      customer: { select: { phone: true, firstName: true } },
    },
    orderBy: { contactVerifiedAt: "asc" },
    take: 10,
  });
  for (const booking of bookings) {
    const now = new Date();
    const to = normalizeTwilioRecipient(booking.customer.phone ?? "");
    const firstName = booking.customer.firstName?.trim() || "there";
    if (!to || !booking.publicReference || !booking.holdExpiresAt) continue;
    const token = bookingReminderToken(booking.publicReference, booking.holdExpiresAt, linkKey);
    try {
      await guardDlpTransfer({
        organisationId, facilityId: booking.facilityId, resourceId: booking.id,
        channel: "WHATSAPP", classification: "confidential", content: firstName,
        approvedRecipient: to, recipient: to,
      });
    } catch {
      result.review++;
      continue;
    }
    // Claim only while the reservation is still eligible, before any external send.
    const claimed = await db.reservation.updateMany({
      where: { ...readyBookings(organisationId, new Date()), id: booking.id,
        customer: { phone: booking.customer.phone, phoneVerifiedAt: { not: null } },
        holdExpiresAt: { equals: booking.holdExpiresAt, gt: new Date(Date.now() + 30 * 60 * 1000) },
      },
      data: { whatsappReminderClaimedAt: now },
    });
    if (claimed.count !== 1) continue;
    result.attempted++;
    let outcome = "delivery_unknown";
    let unavailable = false;
    try {
      const response = await fetch("https://api.whatchimp.com/v1/messages", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + apiKey, "Content-Type": "application/json",
          "Idempotency-Key": "booking-reminder:" + booking.id,
        },
        body: JSON.stringify(whatChimpReminderBody(channel, to, firstName, token)),
        signal: AbortSignal.timeout(8000),
        redirect: "error",
      });
      outcome = response.ok ? "accepted" : "provider_" + response.status;
      unavailable = [401, 403, 404, 429].includes(response.status) || response.status >= 500;
      await response.body?.cancel();
    } catch {
      // Keep the claim when delivery is uncertain to avoid duplicate messages.
      unavailable = true;
    }
    if (outcome === "accepted") result.accepted++;
    else result.review++;
    await db.auditEvent.create({ data: {
      organisationId, facilityId: booking.facilityId, entityType: "Reservation",
      entityId: booking.id, action: "public_reservation.booking_reminder_attempted", after: { outcome },
    } });
    if (unavailable) break;
  }
  return result;
}
