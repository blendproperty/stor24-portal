"use client";

import { useActionState } from "react";
import { saveStaffUseExceptionAction } from "@/app/actions/leasing";
import type { StaffUseView } from "@/lib/reservation-move-in";

export function StaffUseExceptionForm({ reservationId, staffUse, canRequest, canApprove }: {
  reservationId: string;
  staffUse: StaffUseView;
  canRequest: boolean;
  canApprove: boolean;
}) {
  const [result, submit, busy] = useActionState(
    (_: { error: string }, data: FormData) => saveStaffUseExceptionAction(data), { error: "" },
  );
  const requesting = canRequest && staffUse.eligible && (!staffUse.status || staffUse.status === "DECLINED");
  const reviewing = canApprove && !staffUse.requestedByViewer && (staffUse.status === "PENDING" || staffUse.status === "APPROVED");
  return <section id="staff-use-exception" className="handover-check" aria-labelledby="staff-use-heading">
    <h3 id="staff-use-heading">Complimentary staff use</h3>
    <p>The signed booking shows {staffUse.quotedMonthlyRent.toLocaleString("en-ZA", { style: "currency", currency: "ZAR" })} per month. This exception sets rent to R0,00 from the booking start date and keeps the signed agreement and the existing EFT on account.</p>
    {staffUse.status && <p role="status"><strong>{{
      PENDING: "Awaiting independent approval", APPROVED: staffUse.needsReview ? "Approval needs review" : "Approved at R0,00 per month", DECLINED: "Request declined or withdrawn",
    }[staffUse.status]}</strong>{staffUse.reason && <> · {staffUse.reason}</>}</p>}
    {(requesting || reviewing) && <form action={submit}>
      <input type="hidden" name="reservationId" value={reservationId} />
      {reviewing && <input type="hidden" name="requestId" value={staffUse.id} />}
      <fieldset disabled={busy}>
        {requesting && <label>Staff-use reason<textarea name="reason" minLength={10} maxLength={500} required /></label>}
        <label className="handover-attestation"><input type="checkbox" name="staffUseConfirmed" required />
          {requesting ? " I confirm this booking is for eligible staff use." : " I confirm I have reviewed this staff-use request and its rent and payment treatment."}
        </label>
        <div className="handover-actions">
          {requesting && <button className="button button-secondary" name="decision" value="request">Request staff-use exception</button>}
          {reviewing && staffUse.status === "PENDING" && staffUse.eligible &&
            <button className="button button-primary" name="decision" value="approve">Approve R0 monthly rent</button>}
          {reviewing && <button className="button button-secondary" name="decision" value={staffUse.status === "APPROVED" ? "withdraw" : "decline"}>
            {staffUse.status === "APPROVED" ? "Withdraw approval" : "Decline request"}
          </button>}
        </div>
      </fieldset>
      {result.error && <p className="form-error" role="alert">{result.error}</p>}
    </form>}
  </section>;
}
