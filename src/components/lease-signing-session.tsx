"use client";

import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/page-header";

type Session = {
  accountId: string; reservationId: string | null; leadId: string | null;
  completed: boolean; paperAgreement?: boolean; paperUploadAvailable?: boolean; signingUnavailable?: boolean; paperCustomer?: string; paperUnit?: string; reconciling?: boolean; dispatchRequired?: boolean;
  paymentMethod?: string | null; mandate?: { status: string; signedPdfSha256: string | null } | null;
  signers: { name: string; order: number; status: string; signingUrl: string | null }[];
};

export function LeaseSigningSession({ documentId, preferPaper = false }: { documentId: string; preferPaper?: boolean }) {
  const [session, setSession] = useState<Session | null>(null);
  const [uploading, setUploading] = useState(false);
  const [scan, setScan] = useState<File | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [showPaper, setShowPaper] = useState(preferPaper);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [mandateUrl, setMandateUrl] = useState<string | null>(null);
  const load = useCallback(async (background = false) => {
    if (!documentId) { setError("Choose the saved lease from its account."); return; }
    setBusy(true); if (!background) setError(""); setCopied(false); setMandateUrl(null);
    try {
      const response = await fetch(`/api/v1/documents/${encodeURIComponent(documentId)}/signing-session`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message ?? "Signing is unavailable. Retry or review the saved account.");
      setSession(payload.data);
    } catch (error) {
      setSession(null); // Never leave a stale signing link available after a failed refresh.
      setScan(null);
      setConfirmed(false);
      setError(error instanceof Error ? error.message : "Signing status could not be loaded.");
    } finally { setBusy(false); }
  }, [documentId]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    const refresh = () => { void load(true); };
    window.addEventListener("focus", refresh);
    return () => { window.clearTimeout(timer); window.removeEventListener("focus", refresh); };
  }, [load]);
  async function copyLink(url: string) {
    try { await navigator.clipboard.writeText(url); setCopied(true); }
    catch { setError("The link could not be copied. Open signing on the customer's device or use email follow-up."); }
  }
  async function prepare() {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/v1/documents/${encodeURIComponent(documentId)}/signing-session`, { method: "POST" });
      if (!response.ok) throw new Error("Signing could not be prepared. The saved account is retained; retry or ask an authorised manager to review the integration.");
      await load();
    } catch (error) { setError(error instanceof Error ? error.message : "Signing could not be prepared."); }
    finally { setBusy(false); }
  }
  async function uploadScan() {
    if (!scan || !confirmed || uploading) return;
    setUploading(true); setError("");
    try {
      const response = await fetch(`/api/v1/documents/${encodeURIComponent(documentId)}/paper-agreement`, {
        method: "POST", body: scan, headers: { "Content-Type": "application/pdf", "X-STOR24-Paper-Confirmed": "true" },
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.error?.message ?? "The upload could not be confirmed. Check the saved agreement before trying again.");
      }
      setScan(null); setConfirmed(false);
      await load();
    } catch (error) {
      setError(error instanceof Error && !(error instanceof TypeError) ? error.message : "Connection lost. Check the account for a saved PDF before trying again.");
    } finally { setUploading(false); }
  }
  async function prepareMandate() {
    setBusy(true); setError(""); setMandateUrl(null);
    try {
      const response = await fetch(`/api/v1/documents/${encodeURIComponent(documentId)}/mandate-session`, { method: "POST" });
      const payload = await response.json();
      if (!response.ok || !payload.data?.setupUrl) throw new Error("The separate debit-order mandate could not be prepared. Check the signed lease, customer and account terms before retrying.");
      setMandateUrl(payload.data.setupUrl);
    } catch (error) { setError(error instanceof Error ? error.message : "Mandate setup is unavailable."); }
    finally { setBusy(false); }
  }
  const paperForm = !session?.completed && (session?.paperAgreement || (showPaper && session?.paperUploadAvailable));
  const signer = session?.signers.find(s => s.signingUrl);
  const paperHeading = "Upload signed agreement";

  if (paperForm && session) return (
    <div className="page-stack">
      <PageHeader eyebrow="Lead to lease" title={paperHeading}
        description="Attach the completed and signed STOR24 form or a scan of the signed agreement." />
      <section className="panel lease-signing-panel paper-agreement-panel" aria-label="Signed paper agreement" data-guide="assisted-signing">
        <header className="paper-agreement-customer">
          <h2>{session.paperCustomer || "Customer"}</h2>
          {session.paperUnit && <span>Unit {session.paperUnit}</span>}
        </header>

        <form className="paper-agreement-form" aria-busy={uploading} onSubmit={event => { event.preventDefault(); void uploadScan(); }}>
          <div className="paper-agreement-file">
            <label htmlFor="signed-paper-pdf">Signed agreement PDF</label>
            <p id="signed-paper-hint">Include all pages, initials and signatures in one unlocked PDF, up to 8 MB.</p>
            <input id="signed-paper-pdf" aria-describedby="signed-paper-hint" required type="file" accept="application/pdf,.pdf" disabled={uploading} onChange={event => {
              const file = event.target.files?.[0] ?? null;
              setConfirmed(false);
              if (file && file.size > 8 * 1024 * 1024) {
                event.target.value = "";
                setScan(null);
                setError("Use a PDF of 8 MB or less.");
              } else {
                setScan(file);
                setError("");
              }
            }} />
          </div>
          <label className="paper-agreement-confirmation">
            <input required type="checkbox" checked={confirmed} disabled={uploading} onChange={event => setConfirmed(event.target.checked)} />
            <span>I checked that this is the complete agreement for this customer and unit and that all required parties signed.</span>
          </label>
          {!session.paperAgreement && <p className="paper-agreement-note">Saving the scan closes the electronic signing link for this lease.</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="paper-agreement-actions">
            <button className="button button-primary" disabled={busy || uploading || !scan || !confirmed}>{uploading ? "Saving PDF..." : busy ? "Checking lease..." : "Save signed agreement"}</button>
            <a className="button button-secondary" href={`/operations/accounts?accountId=${encodeURIComponent(session.accountId)}`}>Back to account</a>
          </div>
        </form>
        {!session.paperAgreement && <button type="button" className="paper-agreement-switch" disabled={busy || uploading} onClick={() => {
          setShowPaper(false);
          setScan(null);
          setConfirmed(false);
          setError("");
        }}>Return to electronic signing</button>}
      </section>
    </div>
  );
  return <div className="page-stack">
    <PageHeader eyebrow="Lead to lease" title={session?.completed ? "Lease agreement signed" : !session && preferPaper ? paperHeading : "Review and sign now"}
      description={!session && preferPaper ? "Attach the completed and signed STOR24 form or a scan of the signed agreement." : "Complete agreement review and signing during the visit or call, then continue with this customer's account."} />
    <section className="panel lease-signing-panel" aria-label="Agreement signing session" data-guide="assisted-signing">
      {session && !session.paperAgreement && <><p>For a walk-in, let the customer review, initial and sign on the counter device. For a phone-in, share the customer signing link and stay on the call. The customer provides their own acceptance and signature.</p>
      <p>After customer signing, the authorised representative completes their signing step if required. BlendSign sends the completed agreement afterwards.</p></>}
      {session?.signingUnavailable && <p role="status">The electronic signing link is unavailable. Refresh signing status or upload the signed paper agreement if it is already signed.</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {session?.dispatchRequired && <p role="status">The lease and account are saved, but signing could not be prepared. Retry signing preparation for this saved lease.</p>}
      {session?.reconciling && <p role="status">BlendSign has completed signing. Waiting for the saved document confirmation; refresh before continuing.</p>}
      {session?.signers.map(s => <p key={s.order}>{s.name}: {s.status.replaceAll("_", " ")}</p>)}
      <div className="form-actions">
        {session?.dispatchRequired && <button type="button" className="button button-primary" disabled={busy} onClick={() => void prepare()}>Prepare signing for saved lease</button>}
        {session?.paperUploadAvailable && !session.paperAgreement && !session.completed && <button type="button" className="button button-secondary" disabled={busy || uploading} onClick={() => { setShowPaper(true); setError(""); }}>Upload signed paper agreement</button>}
        {!busy && signer?.signingUrl && <>
          <a className="button button-primary" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" href={signer.signingUrl}>Open signing for {signer.name}</a>
          <button type="button" className="button button-secondary" onClick={() => void copyLink(signer.signingUrl!)}>Copy signing link for phone-in</button>
        </>}
        <button type="button" className="button button-secondary" disabled={busy} onClick={() => void load()}>{busy ? "Checking signing status..." : "Refresh signing status"}</button>
      </div>
      {session?.paperAgreement && session.completed && <a className="button button-secondary" href={`/api/v1/documents/${encodeURIComponent(documentId)}/signed`}>Download signed agreement</a>}
      {copied && <p role="status">Signing link copied. Share it with this signer during the call.</p>}
      {session?.completed && <p role="status">The signed agreement is saved. Continue with payment and move-in checks; signing does not confirm payment or key handover.</p>}
      {session?.completed && session.paymentMethod === "DEBIT_ORDER" && <section className="form-section" aria-label="Separate debit-order mandate">
        <h2>Complete the separate debit-order mandate</h2>
        <p>The storage agreement is signed. The customer must also review the debit amount, schedule and bank authority, enter their bank details securely with Netcash, and sign the mandate using their own OTP.</p>
        <p role="status">{session.mandate?.status === "SIGNED" ? session.mandate.signedPdfSha256 ? "Mandate confirmed and signed PDF attached. Payment and move-in checks remain separate." : "Mandate signed; signed PDF attachment is still pending." : "Bank mandate not yet confirmed. The storage agreement PDF is not the bank mandate."}</p>
        <button className="button button-primary" disabled={busy} onClick={() => void prepareMandate()}>Prepare customer mandate signing</button>
        {mandateUrl && <div className="form-actions"><a className="button button-primary" href={mandateUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Open customer mandate on this device</a><button className="button button-secondary" onClick={() => void copyLink(mandateUrl)}>Copy mandate link for customer&apos;s phone</button></div>}
      </section>}
      <div className="form-actions">
        {session && <a className="button button-secondary" href={`/operations/accounts?accountId=${encodeURIComponent(session.accountId)}`}>{session.completed ? "Continue to payment and account" : "Review saved account"}</a>}
        {session?.paperAgreement && session.completed && <a className="button button-secondary" href={session.reservationId ? `/operations/move-in?reservation=${encodeURIComponent(session.reservationId)}` : "/operations/move-in"}>Review move-in checks</a>}
        {session?.leadId && <a className="button button-secondary" href={`/leads?lead=${encodeURIComponent(session.leadId)}`}>Back to enquiry journey</a>}
        {session?.dispatchRequired && <a className="button button-secondary" href="/integrations">Review signing dispatch</a>}
        {!session && <a className="button button-secondary" href={`/operations/accounts?documentId=${encodeURIComponent(documentId)}`}>Review saved account</a>}
      </div>
    </section>
  </div>;
}
