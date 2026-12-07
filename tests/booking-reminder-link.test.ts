import test from "node:test";
import assert from "node:assert/strict";
import { bookingReminderReference, bookingReminderToken } from "../src/lib/booking-reminder-link";

test("a booking reminder link is signed, booking-specific and expires at the original hold", () => {
  const reference = "ST24-20261201-AB1234";
  const key = "synthetic-test-key-only-32-characters";
  const expires = new Date("2026-12-01T10:00:00Z");
  const before = new Date(expires.getTime() - 1);
  const token = bookingReminderToken(reference, expires, key);
  assert.equal(bookingReminderReference(token, key, before), reference);
  assert.equal(bookingReminderReference(token, key, expires), null);
  assert.equal(bookingReminderReference(token, undefined, before), null);
  assert.equal(bookingReminderReference(token, key + "wrong", before), null);
  assert.equal(bookingReminderReference(token.replace("AB1234", "AB1235"), key, before), null);
  assert.equal(bookingReminderReference(token + ".extra", key, before), null);
});
