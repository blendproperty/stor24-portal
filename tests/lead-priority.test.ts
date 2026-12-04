import assert from "node:assert/strict";
import test from "node:test";
import { leadPriority } from "../src/lib/lead-priority";

const today = Date.parse("2026-12-04");
const enquiry = {
  stage: "NEW",
  source: "Google Ads form",
  createdAt: "2026-12-04T08:00:00Z",
  expectedMoveIn: null,
  notes: null,
  desiredUnitType: null,
  customer: { email: "customer@example.com", phone: "+27110000000" },
  reservations: [],
};

test("reachable enquiries earn points with timing to confirm across channels", () => {
  for (const source of ["Google Ads form", "Facebook Ads form", "WhatsApp", "Phone in", "Walk-in"]) {
    assert.deepEqual(leadPriority({ ...enquiry, source }, today), {
      band: "cold", score: 20, timingUnconfirmed: true, urgent: false, contactToConfirm: false,
    });
  }
  assert.equal(leadPriority({ ...enquiry, customer: { email: null, phone: "+27110000000" } }, today)?.score, 15);
  assert.deepEqual(leadPriority({ ...enquiry, customer: null }, today), {
    band: "unknown", score: null, timingUnconfirmed: true, urgent: false, contactToConfirm: true,
  });
});

test("common intake timing labels use confirmed dates or the original enquiry day", () => {
  for (const notes of [
    "Move-in timing: Tomorrow",
    "Timing: within the next 3 days",
    "Preferred start: 06/12/2026",
    "Preferred start: 2026-12-06",
  ]) {
    assert.deepEqual(leadPriority({ ...enquiry, notes }, today), {
      band: "hot", score: 75, timingUnconfirmed: false, urgent: true, contactToConfirm: false,
    });
  }
  assert.equal(leadPriority({ ...enquiry, notes: "Timing: ASAP", createdAt: "2026-12-02T09:00:00Z" }, today)?.band, "cold");
  assert.equal(leadPriority({ ...enquiry, notes: "Timing: ASAP", expectedMoveIn: "2027-01-20" }, today)?.band, "cold");
  for (const notes of ["Timing: not sure", "Other: tomorrow", "Timing: 2026-12-32", "Timing: tomorrow\nTiming: next year"]) {
    assert.equal(leadPriority({ ...enquiry, notes }, today)?.timingUnconfirmed, true);
  }
});

test("scores and bands agree and the scale reaches 100", () => {
  const requestedUnit = { name: "10 m²" };
  assert.equal(leadPriority({ ...enquiry, notes: "Space requirement: 5 pallets" }, today)?.score, 30);
  assert.equal(leadPriority({ ...enquiry, notes: "Storage use: Not provided yet" }, today)?.score, 20);
  assert.equal(leadPriority({ ...enquiry, desiredUnitType: requestedUnit }, today)?.score, 45);
  assert.equal(leadPriority({ ...enquiry, desiredUnitType: requestedUnit }, today)?.band, "warm");
  const complete = leadPriority({
    ...enquiry, expectedMoveIn: "2026-12-05", desiredUnitType: requestedUnit, stage: "VIEWING_BOOKED",
  }, today);
  assert.equal(complete?.score, 100);
  assert.equal(complete?.band, "hot");
});

test("booked, lost and known test enquiries are excluded", () => {
  assert.equal(leadPriority({ ...enquiry, stage: "RESERVED" }, today), null);
  assert.equal(leadPriority({ ...enquiry, stage: "LOST" }, today), null);
  assert.equal(leadPriority({ ...enquiry, customer: { ...enquiry.customer, email: "test@example.invalid" } }, today), null);
});
