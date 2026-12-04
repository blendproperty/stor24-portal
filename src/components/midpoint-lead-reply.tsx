"use client";

import { useState } from "react";

export function MidpointLeadReply({ leadId, aiEnabled }: { leadId: string; aiEnabled: boolean }) {
  const [context, setContext] = useState("");
  const [reply, setReply] = useState("");
  const [generating, setGenerating] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function generate() {
    setGenerating(true);
    setStatus("");
    setError("");
    try {
      const response = await fetch(`/api/v1/leads/${encodeURIComponent(leadId)}/reply-draft`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ context }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error?.message || "Could not generate a reply.");
      setReply(result.data.reply);
      setStatus("Draft ready to edit.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not generate a reply.");
    } finally {
      setGenerating(false);
    }
  }

  async function copyReply() {
    setStatus("");
    setError("");
    try {
      await navigator.clipboard.writeText(reply.trim());
      setStatus("Reply copied. Paste it into the customer’s existing conversation and send it there.");
    } catch {
      setError("Clipboard access failed. Select and copy the reply from the text box.");
    }
  }

  return <details className="leads-scoring-guide midpoint-reply">
    <summary>Prepare a customer reply</summary>
    <div className="leads-edit-form">
      {aiEnabled ? <>
        <label>Storage context for AI (optional)
          <textarea rows={2} maxLength={500} value={context} disabled={generating}
            onChange={event => setContext(event.target.value)}
            placeholder="Example: Two-bedroom flat, including a sofa and appliances"/>
        </label>
        <p className="leads-caption">OpenAI receives the saved storage type, unit type, move-in date, sales stage and any context you enter here. Leave out names, contact details and other personal information.</p>
        <button type="button" className="button button-secondary" disabled={generating || Boolean(reply.trim())}
          onClick={() => void generate()}>{generating ? "Generating…" : "Generate AI draft"}</button>
        {reply.trim() && <p className="leads-caption">Clear the reply to generate another draft.</p>}
      </> : <p className="leads-caption">AI drafts are unavailable. You can write a reply below.</p>}
      <label>Reply to review and edit
        <textarea rows={5} maxLength={1500} value={reply} disabled={generating}
          onChange={event => { setReply(event.target.value); setStatus(""); }}/>
      </label>
      <p className="leads-caption">Check the facts before copying. Send the reply in WhatChimp or your existing email conversation, then update the enquiry stage or next follow-up.</p>
      <button type="button" className="button button-secondary" disabled={generating || !reply.trim()}
        onClick={() => void copyReply()}>Copy reviewed reply</button>
      {status && <p role="status">{status}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  </details>;
}
