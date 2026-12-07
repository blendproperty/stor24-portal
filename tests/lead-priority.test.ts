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
  for (const [source, channel] of [["Google Ads form", 15], ["Facebook Ads form", 10], ["WhatsApp", 20], ["Phone in", 20], ["Walk-in", 20]] as const) {
    const priority = leadPriority({ ...enquiry, source }, today);
    assert.equal(priority?.band, channel >= 15 ? "warm" : "qualify");
    assert.equal(priority?.score, 30 + channel);
    assert.equal(priority?.breakdown.route, channel);
    assert.equal(priority?.breakdown.email, 5);
    assert.equal(priority?.timingUnconfirmed, true);
  }
  const noEmail = leadPriority({ ...enquiry, customer: { email: null, phone: "+27110000000" } }, today);
  assert.equal(noEmail?.score, 40);
  assert.equal(noEmail?.breakdown.email, 0);
  const unknown = leadPriority({ ...enquiry, source: "Other", customer: null }, today);
  assert.equal(unknown?.band, "unknown");
  assert.equal(unknown?.score, null);
});

test("common intake timing labels use confirmed dates or the original enquiry day", () => {
  for (const notes of [
    "Move-in timing: Tomorrow",
    "Timing: within the next 3 days",
    "Preferred start: 06/12/2026",
    "Preferred start: 2026-12-06",
  ]) {
    const priority = leadPriority({ ...enquiry, notes }, today);
    assert.equal(priority?.band, "hot");
    assert.equal(priority?.score, 75);
    assert.equal(priority?.breakdown.timing, 25);
    assert.equal(priority?.breakdown.urgencyAdjustment, 5);
  }
  assert.equal(leadPriority({ ...enquiry, notes: "Timing: ASAP", createdAt: "2026-12-02T09:00:00Z" }, today)?.band, "qualify");
  assert.equal(leadPriority({ ...enquiry, notes: "Timing: ASAP", expectedMoveIn: "2027-01-20", createdAt: "2026-11-10T09:00:00Z" }, today)?.band, "cold");
  for (const notes of ["Timing: not sure", "Other: tomorrow", "Timing: 2026-12-32", "Timing: tomorrow\nTiming: next year"]) {
    assert.equal(leadPriority({ ...enquiry, notes }, today)?.timingUnconfirmed, true);
  }
});

const search = {
  version: 1, consent: "granted", landingPage: "/book", conversionPage: "/book", pages: ["/book"],
  source: "google", medium: "cpc", advertising: { campaign: "stor24_midrand_search", campaignId: "24315694704" },
} as const;

test("WhatsApp outranks native forms and Search adds more than Meta for the same route", () => {
  const attributedSearch = { ...search, pages: [...search.pages] };
  const meta = { source: "meta", medium: "paid_social", method: "whatsapp_ad", adId: "12345" } as const;
  const whatsapp = { ...enquiry, source: "WhatsApp" };
  assert.equal(leadPriority({ ...whatsapp, attribution: attributedSearch }, today)?.score, 55);
  assert.equal(leadPriority({ ...whatsapp, attribution: meta }, today)?.score, 52);
  assert.equal(leadPriority(whatsapp, today)?.score, 50);
  assert.equal(leadPriority({ ...enquiry, attribution: attributedSearch }, today)?.score, 45);
});

test("qualify and cold distinguish unknown and known timing, and the scale reaches 100", () => {
  const requestedUnit = { name: "10 m²" };
  assert.equal(leadPriority({ ...enquiry, notes: "Space requirement: 5 pallets" }, today)?.score, 55);
  assert.equal(leadPriority({ ...enquiry, notes: "Storage use: Not provided yet" }, today)?.score, 45);
  assert.equal(leadPriority({ ...enquiry, desiredUnitType: requestedUnit }, today)?.band, "warm");
  assert.equal(leadPriority({ ...enquiry, expectedMoveIn: "2027-01-20", createdAt: "2026-11-10T09:00:00Z" }, today)?.band, "cold");
  const complete = leadPriority({
    ...enquiry, source: "WhatsApp", attribution: { ...search, pages: [...search.pages] },
    expectedMoveIn: "2026-12-05", desiredUnitType: requestedUnit, stage: "VIEWING_BOOKED",
  }, today);
  assert.equal(complete?.score, 100);
  assert.equal(complete?.band, "hot");
});

test("newer enquiries receive more points and imported ones use the original day", () => {
  for (const [received, bonus] of [
    ["2026-12-04T08:00:00Z", 10], ["2026-12-02T08:00:00Z", 7], ["2026-11-28T08:00:00Z", 4],
    ["2026-11-23T08:00:00Z", 2], ["2026-11-15T08:00:00Z", 0],
  ] as const) {
    const priority = leadPriority({ ...enquiry, createdAt: received }, today);
    assert.equal(priority?.breakdown.freshness, bonus);
    assert.equal(priority?.score, 35 + bonus);
  }
  const imported = leadPriority({ ...enquiry, originalSubmissionDate: "2026-11-17", notes: "Timing: tomorrow" }, today);
  assert.equal(imported?.score, 35);
  assert.equal(imported?.timingUnconfirmed, true);
  assert.equal(leadPriority({ ...enquiry, originalSubmissionDate: "2026-12-31" }, today)?.score, 45);
});

test("booked, lost and known test enquiries are excluded", () => {
  assert.equal(leadPriority({ ...enquiry, stage: "RESERVED" }, today), null);
  assert.equal(leadPriority({ ...enquiry, stage: "LOST" }, today), null);
  assert.equal(leadPriority({ ...enquiry, customer: { ...enquiry.customer, email: "test@example.invalid" } }, today), null);
});
