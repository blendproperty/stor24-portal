"use client";

import { useState } from "react";

export function MyStorInvitationTestForm() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(formData: FormData) {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/communications/test-mystor", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mobileEnding: formData.get("mobileEnding"), consent: formData.get("consent") === "on" }),
      });
      const result = await response.json();
      if (!response.ok) {
        setMessage(result.error?.message ?? "The test could not be confirmed. Check Communications before retrying.");
        return;
      }
      setMessage([
        result.data.emailAccepted ? "Email accepted for delivery." : "Email delivery was not confirmed.",
        result.data.whatsappAccepted ? "WhatsApp accepted for delivery." : "WhatsApp delivery was not confirmed.",
      ].join(" "));
    } catch {
      setMessage("The test result could not be confirmed. Check Communications before retrying.");
    } finally {
      setBusy(false);
    }
  }

  return <form action={submit} className="sms-test-form">
    <p className="panel-subtitle">Send the live invitations to your staff email and the mobile saved against that email in STOR24. This creates no lease, charge or handover.</p>
    <label><span>Last four digits of your saved mobile</span><input name="mobileEnding" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required /></label>
    <label className="check-label"><input name="consent" type="checkbox" required /> I agree to receive this WhatsApp test on my number.</label>
    <button className="button button-primary" type="submit" disabled={busy}>{busy ? "Sending…" : "Send both"}</button>
    {message && <p role="status">{message}</p>}
  </form>;
}
