import {enquiryLocationInputSchema} from "./enquiry-location";
import { leadAttributionSchema } from "@/lib/lead-attribution";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {metaConversionConsent} from "./meta-conversion-contract";

export const publicReservationSchema = z.object({
  enquiryLocation: enquiryLocationInputSchema.optional(),
  walkInToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  facilitySlug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100),
  unitId: z.string().trim().min(1).max(64),
  storagePackageId: z.string().trim().cuid().optional(),
  customPackageItems: z.array(z.object({
    productId: z.string().trim().cuid(),
    quantity: z.number().int().min(1).max(100),
  })).max(30).optional(),
  productLine: z.enum(["STORAGE", "MICRO_WAREHOUSE"]).default("STORAGE"),
  businessDetails: z.object({ companyName: z.string().trim().max(150), registrationNumber: z.string().trim().max(80).optional(), taxNumber: z.string().trim().max(80).optional(), intendedUse: z.string().trim().max(500).optional() }).optional(),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  email: z.email().transform((value) => value.trim().toLowerCase()),
  phone: z.string().trim().min(7).max(30),
  intendedMoveIn: z.coerce.date().optional(),
  expectedRentalDuration: z.enum(["ONE_MONTH", "TWO_TO_THREE_MONTHS", "FOUR_TO_SIX_MONTHS", "LONGER", "UNSURE"]).optional(),
  journey: z.enum(["RENTAL", "VIEWING"]).default("RENTAL"),
  viewingAt: z.coerce.date().optional(),
  privacyNoticeVersion: z.string().trim().max(80).optional(),
  whatsappBookingReminder: z.literal(true).optional(),
  communicationConsent: z.object({
    email: z.boolean().default(false),
    sms: z.boolean().default(false),
    phone: z.boolean().default(false),
    whatsapp: z.boolean().default(false),
  }).default({ email: false, sms: false, phone: false, whatsapp: false }),
  idempotencyKey: z.string().trim().min(16).max(100),
  attribution: leadAttributionSchema.optional().catch(undefined),
  conversionTracking: metaConversionConsent.optional().catch(undefined),
  websitePath: z.string().trim().max(300).optional(),
  honeypot: z.string().max(0).optional(),
}).superRefine((value, context) => {
  if (value.productLine === "MICRO_WAREHOUSE" && !value.businessDetails?.companyName) context.addIssue({ code: "custom", path: ["businessDetails", "companyName"], message: "Enter your business name." });
  if (value.storagePackageId && value.customPackageItems?.length) {
    context.addIssue({ code: "custom", path: ["customPackageItems"], message: "Choose a package or build your own, not both." });
  }
  if (value.journey === "VIEWING" && !value.viewingAt) {
    context.addIssue({ code: "custom", path: ["viewingAt"], message: "Choose a viewing appointment." });
  }
});

export type PublicReservationInput = Omit<z.infer<typeof publicReservationSchema>, "productLine"> & { productLine?: "STORAGE" | "MICRO_WAREHOUSE" };

export function secureKeyMatches(provided: string | null, configured: string | undefined) {
  if (!provided || !configured || configured.length < 32) return false;
  const left = createHash("sha256").update(provided).digest();
  const right = createHash("sha256").update(configured).digest();
  return timingSafeEqual(left, right);
}

export function publicApiAuthorized(request: Request) {
  return secureKeyMatches(
    request.headers.get("x-stor24-public-key"),
    process.env.PUBLIC_BOOKING_API_KEY,
  );
}

export function publicAvailability(status: string) {
  return status === "AVAILABLE" ? "AVAILABLE" : "UNAVAILABLE";
}

export function publicElementConfig(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const config = value as Record<string, unknown>;
  return {
    ...(typeof config.mirrored === "boolean" ? { mirrored: config.mirrored } : {}),
    ...(typeof config.flippedVertical === "boolean" ? { flippedVertical: config.flippedVertical } : {}),
    ...(typeof config.variant === "string" && config.variant.length <= 40 ? { variant: config.variant } : {}),
  };
}

export function createPublicReference(now = new Date(), token = randomBytes(3).toString("hex")) {
  const day = now.toISOString().slice(0, 10).replaceAll("-", "");
  return `ST24-${day}-${token.toUpperCase()}`;
}

export function reservationHoldHours(raw = process.env.PUBLIC_RESERVATION_HOLD_HOURS) {
  const parsed = Number(raw ?? 24);
  return Number.isFinite(parsed) ? Math.min(168, Math.max(1, Math.round(parsed))) : 24;
}

export function publicViewingWindowHours(raw = process.env.PUBLIC_VIEWING_WINDOW_HOURS) {
  const parsed = Number(raw ?? 24);
  return Number.isFinite(parsed) ? Math.min(72, Math.max(1, Math.round(parsed))) : 24;
}

export function confirmedPublicHoldExpiry(verifiedAt: Date, journey = "RENTAL", viewingAt?: Date | null, holdHours = reservationHoldHours()) {
  const minimumExpiry = verifiedAt.getTime() + holdHours * 60 * 60 * 1000;
  const viewingExpiry = journey === "VIEWING" && viewingAt ? viewingAt.getTime() + 60 * 60 * 1000 : 0;
  return new Date(Math.max(minimumExpiry, viewingExpiry));
}

export function publicReservationVerificationEnabled(raw = process.env.PUBLIC_RESERVATION_VERIFICATION_ENABLED) {
  return raw?.trim().toLowerCase() === "true";
}

// Current references use ST24-YYYYMMDD-XXXXXX. Older live reservations used a
// longer ST24-T-* identifier, so verification must validate a bounded Stor24
// identifier and let the database lookup decide whether it is genuine/active.
export const publicReservationReferenceSchema = z.string().trim().min(6).max(100).regex(/^ST24-[A-Z0-9-]+$/i);

export const publicReservationVerificationSchema = z.object({
  reference: publicReservationReferenceSchema,
  code: z.string().trim().regex(/^\d{6}$/),
});

export const publicReservationResendSchema = z.object({
  reference: publicReservationReferenceSchema,
  bookingKey: z.string().trim().min(16).max(100).optional(),
});
