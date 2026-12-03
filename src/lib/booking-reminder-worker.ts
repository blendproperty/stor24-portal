import { db } from "@/lib/db";
import { bookingReminderToken, pendingReminderBooking } from "@/lib/booking-reminder-link";
import { guardDlpTransfer } from "@/lib/dlp-transfer-service";
import { normalizeTwilioRecipient } from "@/lib/integrations/twilio-provider";
import { publicReservationVerificationEnabled } from "@/lib/public-booking-contract";
import { privacyHash, rateLimit } from "@/lib/request-security";
import type { Prisma } from "@/generated/prisma/client";

const minute = 60_000;

function readyBookings(organisationId: string, now: Date): Prisma.ReservationWhereInput {
  const minimumExpiry = new Date(now.getTime() + 4 * minute);
  return {
    ...pendingReminderBooking(now),
    facility: { publicSlug: "midpoint", active: true, publicBookingEnabled: true, organisationId },
    updatedAt: { lte: new Date(now.getTime() - 3 * minute) },
    whatsappReminderClaimedAt: null, publicReference: { not: null },
    holdExpiresAt: { gt: minimumExpiry }, verificationExpiresAt: { gt: minimumExpiry },
    verificationAttempts: 0,
  };
}

function whatChimpReminderBody(from: string, to: string, token: string) {
  return {
    from, to,
    template: {
      name: "stor24_continue_booking",
      language: "en",
      values: ["there", token],
      buttons: [{ payload: "stor24_booking_reminder_stop", action: "unsubscribe" }],
    },
  };
}

export async function processBookingReminders(organisationId: string) {
  const apiKey = process.env.WHATCHIMP_STOR24_REMINDER_API_KEY;
  const channel = process.env.WHATCHIMP_STOR24_REMINDER_CHANNEL_ID;
  const linkKey = process.env.PUBLIC_BOOKING_API_KEY;
  const result = { attempted: 0, accepted: 0, review: 0 };
  const testPhone = process.env.WHATCHIMP_STOR24_BOOKING_REMINDER_TEST_PHONE;
  if ((!testPhone && process.env.WHATCHIMP_STOR24_BOOKING_REMINDERS_ENABLED !== "true") ||
      !publicReservationVerificationEnabled()) return result;
  if (testPhone && !/^\+27\d{9}$/.test(testPhone))
    throw new Error("BOOKING_REMINDER_TEST_PHONE_INVALID");
  // A configured handset always restricts sends, including if the live flag was set.
  const testScope = testPhone ? { phone: testPhone, email: "reserve-now-test@example.invalid" } : undefined;
  if (!apiKey || !channel || !/^ch_[a-z0-9]+$/i.test(channel) || !linkKey || linkKey.length < 32)
    throw new Error("BOOKING_REMINDER_CONFIGURATION_REQUIRED");
  const bookings = await db.reservation.findMany({
    where: { ...readyBookings(organisationId, new Date()), customer: testScope },
    select: {
      id: true, facilityId: true, publicReference: true, holdExpiresAt: true, verificationExpiresAt: true,
      customer: { select: { phone: true } },
    },
    orderBy: { holdExpiresAt: "asc" },
    take: 10,
  });
  for (const booking of bookings) {
    const now = new Date();
    const to = normalizeTwilioRecipient(booking.customer.phone ?? "");
    if (!to || !booking.publicReference || !booking.holdExpiresAt || !booking.verificationExpiresAt) continue;
    const expiresAt = new Date(Math.min(booking.holdExpiresAt.getTime(), booking.verificationExpiresAt.getTime()));
    const token = bookingReminderToken(booking.publicReference, expiresAt, linkKey);
    try {
      await guardDlpTransfer({
        organisationId, facilityId: booking.facilityId, resourceId: booking.id,
        channel: "WHATSAPP", classification: "confidential", content: "STOR24 reservation reminder",
        approvedRecipient: to, recipient: to,
      });
    } catch {
      result.review++;
      continue;
    }
    // Claim only while the reservation is still eligible, before any external send.
    const claimed = await db.reservation.updateMany({
      where: { ...readyBookings(organisationId, new Date()), id: booking.id,
        customer: { ...testScope, phone: booking.customer.phone },
        holdExpiresAt: { equals: booking.holdExpiresAt, gt: new Date(Date.now() + 4 * minute) },
        verificationExpiresAt: { equals: booking.verificationExpiresAt, gt: new Date(Date.now() + 4 * minute) },
      },
      data: { whatsappReminderClaimedAt: now },
    });
    if (claimed.count !== 1) continue;
    if (await rateLimit("reserve-now-reminder:" + privacyHash(to), 1, 24 * 60 * minute)) continue;
    const stillPending = await db.reservation.findFirst({
      where: { ...pendingReminderBooking(new Date()), id: booking.id, verificationAttempts: 0,
        holdExpiresAt: booking.holdExpiresAt, verificationExpiresAt: booking.verificationExpiresAt,
        customer: { ...testScope, phone: booking.customer.phone },
      },
      select: { id: true },
    });
    if (!stillPending) continue;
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
        body: JSON.stringify(whatChimpReminderBody(channel, to, token)),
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
