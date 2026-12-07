import { bookingReminderReference, pendingReminderBooking } from "@/lib/booking-reminder-link";
import { db } from "@/lib/db";
import { publicApiAuthorized } from "@/lib/public-booking-contract";

const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  if (!publicApiAuthorized(request)) return new Response(null, { status: 401, headers });
  const body = await request.json().catch(() => null);
  const token = body?.token;
  const reference = typeof token === "string" && token.length <= 160
    ? bookingReminderReference(token, process.env.PUBLIC_BOOKING_API_KEY)
    : null;
  if (!reference) return new Response(null, { status: 404, headers });
  const booking = await db.reservation.findFirst({
    where: {
      ...pendingReminderBooking(new Date()),
      publicReference: reference, whatsappReminderClaimedAt: { not: null },
    },
    select: { id: true },
  });
  return booking ? Response.json({ reference }, { headers }) : new Response(null, { status: 404, headers });
}
