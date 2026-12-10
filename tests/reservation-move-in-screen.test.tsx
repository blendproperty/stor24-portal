import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ReservationMoveInConfirmation } from "../src/components/reservation-move-in-confirmation";

test("invalid pricing shows review instead of a zero amount or payment actions", () => {
  const html = renderToStaticMarkup(<ReservationMoveInConfirmation reservationId="booking" customerName="CI customer" unitNumber="107" canRecordPayment onBack={() => {}} readiness={{ amountReviewRequired: true, mandateStatus: null, signed: true, leaseId: "original", signedAt: "2026-09-18", requiredAmount: 0, paidAmount: 100, paymentVerified: false, testPayment: false, startDate: "2026-09-18", ready: false, blockers: ["The saved booking amount needs review before payment or key handover."] }} />);
  assert.match(html, /Saved booking amount needs review/);
  assert.match(html, /disabled="">Confirm move-in/);
  assert.doesNotMatch(html, /of R 0|Booking test payment|Record verified receipt|name="handoverConfirmed"/);
});

test("a signed paid booking presents handover and the original document, never another signing form", () => {
  const html = renderToStaticMarkup(<ReservationMoveInConfirmation reservationId="booking" customerName="CI customer" unitNumber="107" onBack={() => {}} readiness={{ mandateStatus: null, signed: true, leaseId: "original", signedAt: "2026-09-18", requiredAmount: 1100, paidAmount: 1100, paymentVerified: true, testPayment: false, startDate: "2026-09-18", ready: true, blockers: [] }} />);
  assert.match(html, /Ready for key collection/);
  assert.match(html, /Confirm move-in \/ key handover/);
  assert.match(html, /public-leases\/original\/signed-pdf/);
  assert.match(html, /<input(?=[^>]*name="handoverConfirmed")(?=[^>]*required)[^>]*>/);
  assert.doesNotMatch(html, /Continue to agreement signing|Send lease for signature|pending attorney|name="initialCharge"/);
});

test("test payments keep the signed agreement visible and disable handover", () => {
  const html = renderToStaticMarkup(<ReservationMoveInConfirmation reservationId="booking" customerName="CI customer" unitNumber="107" onBack={() => {}} readiness={{ mandateStatus: null, signed: true, leaseId: "original", signedAt: "2026-09-18", requiredAmount: 1100, paidAmount: 0, paymentVerified: false, testPayment: true, startDate: "2026-09-18", ready: false, blockers: ["A test payment is recorded. It does not clear the real booking for key collection."] }} />);
  assert.match(html, /Agreement signed/);
  assert.match(html, /A test payment is recorded/);
  assert.match(html, /disabled="">Confirm move-in/);
  assert.doesNotMatch(html, /name="handoverConfirmed"|Send lease for signature/);
});


test("blocked handover links an authorised reviewer to this exact booking", () => {
  const props = { reservationId: "booking/with space", customerName: "CI customer", unitNumber: "107", onBack: () => {}, readiness: { mandateStatus: null, signed: true, leaseId: "original", signedAt: "2026-09-18", requiredAmount: 1100, paidAmount: 0, paymentVerified: false, testPayment: true, startDate: "2026-09-30", ready: false, blockers: ["The identity document needs staff acceptance before key handover."] } };
  const html = renderToStaticMarkup(<ReservationMoveInConfirmation {...props} canReviewIdentity />);
  assert.match(html, /href="\/identity\?reservation=booking%2Fwith%20space"/);
  assert.match(html, /Review ID/);
  assert.match(html, /disabled="">Confirm move-in/);
  assert.doesNotMatch(renderToStaticMarkup(<ReservationMoveInConfirmation {...props} />), /href="\/identity/);
});

test("a pending staff-use exception offers approval only to an independent authorised reviewer", () => {
  const props = {
    reservationId: "booking", customerName: "CI customer", unitNumber: "107", onBack: () => {},
    readiness: { mandateStatus: null, signed: true, leaseId: "original", signedAt: "2026-09-18",
      requiredAmount: 1200, paidAmount: 1650, paymentVerified: true, testPayment: false, startDate: "2026-09-18",
      ready: false, blockers: ["Staff-use approval is pending."] },
    staffUse: { eligible: true, id: "request", status: "PENDING" as const, reason: "Eligible employee storage",
      requestedByViewer: false, needsReview: false, quotedMonthlyRent: 1650 },
  };
  const reviewer = renderToStaticMarkup(<ReservationMoveInConfirmation {...props} canApproveStaffUse />);
  assert.match(reviewer, /Approve R0 monthly rent/);
  assert.match(reviewer, /View signed agreement/);
  assert.match(reviewer, /disabled="">Confirm move-in/);
  assert.doesNotMatch(renderToStaticMarkup(<ReservationMoveInConfirmation {...props} />), /Approve R0 monthly rent/);
  assert.doesNotMatch(renderToStaticMarkup(<ReservationMoveInConfirmation {...props} canApproveStaffUse
    staffUse={{ ...props.staffUse, requestedByViewer: true }} />), /Approve R0 monthly rent/);
});
