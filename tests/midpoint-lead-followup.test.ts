import assert from "node:assert/strict";
import test from "node:test";
import { midpointFollowup } from "../src/lib/midpoint-lead-followup";
import { generateMidpointDraft, midpointDraftInput } from "../src/lib/midpoint-lead-draft";

const now = new Date("2026-12-04T09:00:00+02:00");
const lead = { stage: "NEW", source: "WhatsApp", customer: null, reservations: [], nextActionAt: null };

test("queue uses the SAST day boundary and keeps explicit future follow-ups deferred", () => {
  assert.equal(midpointFollowup(lead, now, false)?.label, "First response due");
  assert.equal(midpointFollowup({ ...lead, nextActionAt: "2026-12-04T06:00:00Z" }, now, true)?.label, "Overdue follow-up");
  assert.equal(midpointFollowup({ ...lead, nextActionAt: "2026-12-04T21:59:59Z" }, now, false)?.label, "Follow-up due today");
  assert.equal(midpointFollowup({ ...lead, nextActionAt: "2026-12-04T22:00:00Z" }, now, true), null);
  assert.equal(midpointFollowup({ ...lead, stage: "CONTACTED" }, now, true)?.label, "Move-in within 3 days");
  assert.equal(midpointFollowup({ ...lead, stage: "CONTACTED" }, now, false), null);
});

test("queue keeps genuine viewing work and excludes rental bookings, closed and test leads", () => {
  const viewing = { status: "EXPIRED", journey: "VIEWING", viewingAt: "2026-12-03T14:00:00Z" };
  const viewed = { ...lead, stage: "VIEWING_BOOKED", reservations: [viewing] };
  assert.equal(midpointFollowup(viewed, now, false)?.label, "Viewing follow-up");
  assert.equal(midpointFollowup({ ...viewed, stage: "CONTACTED" }, now, false)?.label, "Viewing follow-up");
  assert.equal(midpointFollowup({ ...viewed, lastStaffReviewAt: "2026-12-03T15:00:00Z" }, now, false), null);
  assert.equal(midpointFollowup({ ...viewed, reservations: [viewing, {
    ...viewing, status: "ACTIVE", viewingAt: "2026-12-05T09:00:00Z",
  }] }, now, false), null);
  assert.equal(midpointFollowup({ ...lead, reservations: [{ status: "ACTIVE", journey: "RENTAL" }] }, now, true), null);
  assert.equal(midpointFollowup({ ...lead, customer: { email: "qa@example.invalid" } }, now, true), null);
  assert.equal(midpointFollowup({ ...lead, stage: "LOST" }, now, true), null);
});

test("draft sends bounded storage facts to a fixed endpoint and accepts only a completed reply", async context => {
  const facts = { product: "self-storage" as const, expectedMoveIn: null, unitType: null, stage: "NEW", context: "Sofa and appliances" };
  assert.equal(midpointDraftInput.safeParse({ context: "a".repeat(501) }).success, false);
  assert.equal(midpointDraftInput.safeParse({ context: "", email: "fiction@example.invalid" }).success, false);
  let completed = true;
  const fetchMock = context.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(init.redirect, "error");
    const body = JSON.parse(String(init.body));
    assert.equal(body.store, false);
    assert.equal(body.max_output_tokens, 350);
    assert.deepEqual(JSON.parse(body.input), facts);
    return Response.json(completed ? {
      status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "When do you need space?" }] }],
    } : { status: "incomplete", output: [] });
  });
  assert.equal(await generateMidpointDraft(facts), "When do you need space?");
  completed = false;
  await assert.rejects(generateMidpointDraft(facts));
  assert.equal(fetchMock.mock.callCount(), 2);
});
