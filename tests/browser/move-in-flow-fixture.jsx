import React from "react";
import { createRoot } from "react-dom/client";
import { ReservationMoveInConfirmation } from "../../src/components/reservation-move-in-confirmation";
const mode = new URLSearchParams(location.search).get("mode");
const staffUseMode = ["staff-request", "staff-review"].includes(mode);
const earlier = mode === "earlier" || mode === "earlier-recorded";
const complete = mode === "complete" || mode === "earlier-recorded", paid = complete || mode === "reviewed" || staffUseMode || earlier;
const progress = { identityStatus: paid ? "ACCEPTED" : "AWAITING_REVIEW", identityAccepted: paid, identityRequired: true, photoStatus: paid && !earlier ? "APPROVED" : "NOT_CAPTURED", photoReviewed: paid && !earlier, photoCollectionEnabled: mode !== "held", handedOver: complete, handedOverAt: complete ? "2026-09-23T09:00:00Z" : null, publicReference: "ST24-SYNTHETIC", ...(mode === "earlier-recorded" ? { handedOverOn: "2026-09-22" } : {}) };
const readiness = { mandateStatus: null, signed: true, leaseId: "fixture", signedAt: "2026-09-23", requiredAmount: 2199, paidAmount: paid ? 2199 : 0, paymentVerified: paid, testPayment: !paid, startDate: earlier ? "2026-09-23" : "2026-09-30", ready: false, pastHandoverReady: mode === "earlier", blockers: earlier ? ["A current staff-approved access photo is required."] : ["Key collection starts on 2026-09-30."] };
const staffUse = staffUseMode ? {
  eligible: true, requestedByViewer: false, needsReview: false, quotedMonthlyRent: 1650,
  ...(mode === "staff-review" ? { id: "staff-use-request", status: "PENDING", reason: "Eligible employee storage" } : {}),
} : undefined;
createRoot(document.getElementById("root")).render(<main className="app-shell"><ReservationMoveInConfirmation reservationId="booking-55" customerName="Synthetic Customer" unitNumber="55" readiness={readiness} progress={progress} staffUse={staffUse} canRequestStaffUse canApproveStaffUse canRecordPayment canReviewIdentity canReviewPhoto canCancel onBack={() => { location.hash = "select-unit"; }} /></main>);
