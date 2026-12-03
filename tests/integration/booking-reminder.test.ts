import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../../src/lib/db";
import { processBookingReminders } from "../../src/lib/booking-reminder-worker";
import { POST as resume } from "../../src/app/api/public/v1/reservations/reminder/route";

test("an opted-in, unfinished Midpoint reservation is claimed once and resolves only while the original hold is active", async (t) => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/stor24_reminder_test");
  process.env.PUBLIC_RESERVATION_VERIFICATION_ENABLED = "true";
  process.env.PUBLIC_BOOKING_API_KEY = "synthetic-booking-api-key-for-reminder";
  process.env.AUTH_SECRET = "synthetic-auth-secret-for-only-this-fixture";
  process.env.WHATCHIMP_STOR24_REMINDER_API_KEY = "synthetic-fixture-key";
  process.env.WHATCHIMP_STOR24_REMINDER_CHANNEL_ID = "ch_Synthetic";
  const requests: { idempotencyKey: string; payload: {
    from: string; to: string; template: { name: string; language: string; values: string[]; buttons: object[] };
  } }[] = [];
  t.mock.method(globalThis, "fetch", async (address: string, init: RequestInit) => {
    assert.equal(address, "https://api.whatchimp.com/v1/messages");
    requests.push({
      idempotencyKey: new Headers(init.headers).get("idempotency-key")!,
      payload: JSON.parse(String(init.body)),
    });
    return new Response(null, { status: 201 });
  });
  const organisation = await db.organisation.create({ data: { name: "Synthetic reminder fixture", slug: randomUUID() } });
  try {
    const facility = await db.facility.create({ data: {
      organisationId: organisation.id, name: "Synthetic Midpoint", code: randomUUID(),
      publicSlug: "midpoint", publicBookingEnabled: true,
    } });
    const unitType = await db.unitType.create({ data: { facilityId: facility.id, name: "Synthetic unit", areaSqMetres: 10 } });
    const unit = await db.unit.create({ data: { facilityId: facility.id, unitTypeId: unitType.id, number: "REM1", monthlyRate: 900 } });
    const customer = await db.customer.create({ data: {
      organisationId: organisation.id, firstName: "Sam", lastName: "Synthetic", type: "INDIVIDUAL",
      phone: "+2781" + String(Math.floor(1_000_000 + Math.random() * 8_999_999)), email: "reserve-now-test@example.invalid",
    } });
    const old = new Date(Date.now() - 4 * 60_000);
    const expires = new Date(Date.now() + 6 * 60_000);
    const common = {
      facilityId: facility.id, customerId: customer.id, unitId: unit.id, quotedRate: 900,
      source: "PUBLIC_WEBSITE", holdExpiresAt: expires, verificationExpiresAt: expires, verificationCodeHash: "a".repeat(64),
      whatsappReminderConsentAt: old, updatedAt: old,
    };
    const booking = await db.reservation.create({ data: { ...common, publicReference: "ST24-20261201-AB1234" } });
    const excluded = await Promise.all([
      db.reservation.create({ data: { ...common, publicReference: "ST24-20261201-AB1235", whatsappReminderConsentAt: null } }),
      db.reservation.create({ data: { ...common, publicReference: "ST24-20261201-AB1236", status: "CANCELLED" } }),
      db.reservation.create({ data: { ...common, publicReference: "ST24-20261201-AB1237", holdExpiresAt: old } }),
      db.reservation.create({ data: { ...common, publicReference: "ST24-20261201-AB1238", verificationCodeHash: null } }),
      db.reservation.create({ data: { ...common, publicReference: "ST24-20261201-AB1239", contactVerifiedAt: new Date() } }),
      db.reservation.create({ data: { ...common, publicReference: "ST24-20261201-AB1244", updatedAt: new Date() } }),
      db.reservation.create({ data: { ...common, publicReference: "ST24-20261201-AB1240", source: "PUBLIC_WALK_IN" } }),
      db.reservation.create({ data: { ...common, publicReference: "ST24-20261201-AB1241", journey: "VIEWING" } }),
      db.reservation.create({ data: { ...common, publicReference: "ST24-20261201-AB1242", productLine: "MICRO_WAREHOUSE" } }),
      db.reservation.create({ data: { ...common, publicReference: "ST24-20261201-AB1243", publicPaymentSessions: { create: {
        amount: 900, description: "Synthetic checkout", checkoutTokenHash: randomUUID(), idempotencyKey: randomUUID(),
        providerReference: randomUUID(), expiresAt: expires,
      } } } }),
      db.reservation.create({ data: { ...common, publicReference: "ST24-20261201-AB1245", verificationAttempts: 1 } }),
      db.reservation.create({ data: { ...common, publicReference: "ST24-20261201-AB1246", verificationExpiresAt: old } }),
    ]);
    delete process.env.WHATCHIMP_STOR24_BOOKING_REMINDERS_ENABLED;
    assert.deepEqual(await processBookingReminders(organisation.id), { attempted: 0, accepted: 0, review: 0 });
    const unrelatedCustomer = await db.customer.create({ data: {
      organisationId: organisation.id, phone: customer.phone, email: "unrelated@example.invalid",
    } });
    const unrelatedBooking = await db.reservation.create({
      data: { ...common, customerId: unrelatedCustomer.id, publicReference: "ST24-20261201-AB1248" },
    });
    process.env.WHATCHIMP_STOR24_BOOKING_REMINDER_TEST_PHONE = customer.phone!;

    const runs = await Promise.all([processBookingReminders(organisation.id), processBookingReminders(organisation.id)]);
    assert.equal(runs.reduce((count, run) => count + run.accepted, 0), 1);
    assert.equal(requests.length, 1);
    const [sent] = requests;
    assert.equal(sent.idempotencyKey, "booking-reminder:" + booking.id);
    assert.equal(sent.payload.from, "ch_Synthetic");
    assert.equal(sent.payload.to, customer.phone);
    assert.equal((await db.reservation.findUniqueOrThrow({ where: { id: unrelatedBooking.id } })).whatsappReminderClaimedAt, null);
    assert.equal(sent.payload.template.name, "stor24_continue_booking");
    assert.equal(sent.payload.template.values[0], "there");
    assert.deepEqual(sent.payload.template.buttons, [{ payload: "stor24_booking_reminder_stop", action: "unsubscribe" }]);
    assert.equal(await db.reservation.count({ where: { id: { in: excluded.map(row => row.id) }, whatsappReminderClaimedAt: { not: null } } }), 0);

    const lookup = (token: string, key?: string) => resume(new Request("https://portal.example.invalid/api/public/v1/reservations/reminder", {
      method: "POST", headers: key ? { "x-stor24-public-key": key } : {}, body: JSON.stringify({ token }),
    }));
    const token = sent.payload.template.values[1];
    assert.equal((await lookup(token)).status, 401);
    assert.equal((await lookup(token.replace("AB1234", "AB1235"), process.env.PUBLIC_BOOKING_API_KEY)).status, 404);
    const resolved = await lookup(token, process.env.PUBLIC_BOOKING_API_KEY);
    assert.equal(resolved.headers.get("Cache-Control"), "private, no-store");
    assert.deepEqual(await resolved.json(), { reference: "ST24-20261201-AB1234" });
    // A second unfinished reservation for the same number cannot trigger a second message.
    await db.reservation.create({ data: { ...common, publicReference: "ST24-20261201-AB1247" } });
    assert.equal((await processBookingReminders(organisation.id)).accepted, 0);
    assert.equal(requests.length, 1);
    await db.reservation.update({ where: { id: booking.id }, data: { contactVerifiedAt: new Date() } });
    assert.equal((await lookup(token, process.env.PUBLIC_BOOKING_API_KEY)).status, 404);
  } finally {
    await db.auditEvent.deleteMany({ where: { organisationId: organisation.id } });
    await db.reservation.deleteMany({ where: { facility: { organisationId: organisation.id } } });
    await db.organisation.delete({ where: { id: organisation.id } });
    await db.$disconnect();
  }
});
