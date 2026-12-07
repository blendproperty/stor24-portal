import { createHmac, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { publicReservationReferenceSchema } from "./public-booking-contract";

function signature(data: string, key: string) {
  return createHmac("sha256", key).update("stor24-booking-reminder:").update(data).digest("base64url");
}

export function bookingReminderToken(reference: string, expiresAt: Date, key: string) {
  const data = [reference, Math.floor(expiresAt.getTime() / 1000)].join(".");
  return data + "." + signature(data, key);
}

export function bookingReminderReference(token: string, key: string | undefined, now = new Date()) {
  const [reference, expiry, supplied, extra] = token.split(".");
  if (!key || key.length < 32 || extra !== undefined ||
      !publicReservationReferenceSchema.safeParse(reference).success ||
      !/^\d{10}$/.test(expiry ?? "") || !/^[\w-]{43}$/.test(supplied ?? "") ||
      Number(expiry) * 1000 <= now.getTime()) return null;
  const expected = signature(reference + "." + expiry, key);
  return timingSafeEqual(Buffer.from(supplied), Buffer.from(expected)) ? reference : null;
}

export function pendingReminderBooking(now: Date): Prisma.ReservationWhereInput {
  return {
    source: "PUBLIC_WEBSITE", productLine: "STORAGE", journey: "RENTAL", status: "ACTIVE",
    facility: { publicSlug: "midpoint", active: true, publicBookingEnabled: true },
    contactVerifiedAt: null, convertedTenancyId: null, whatsappReminderConsentAt: { not: null },
    holdExpiresAt: { gt: now }, verificationExpiresAt: { gt: now },
    verificationCodeHash: { not: null }, verificationAttempts: { lt: 5 },
    publicLease: null, publicPaymentSessions: { none: {} },
  };
}
