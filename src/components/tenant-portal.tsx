"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { ArrowRight, Download, FileText, LogOut, Mail, ShieldCheck, Package, Wallet, KeyRound, CalendarDays, ChevronDown } from "lucide-react";
import { formatSouthAfricaDate, southAfricaDateKey } from "@/lib/south-africa-time";
import type { AccountStatementData } from "@/lib/finance/statement-data";
import { preferredTenantAccount, tenantAccountLabel } from "@/lib/tenant-account-presentation";
import { TenantFacePhoto } from "@/components/tenant-face-photo";
import { AdditionalAccessPeople } from "@/components/additional-access-people";
import { TenantPurchases } from "@/components/tenant-purchases";
import { TenantCardSubscriptions } from "@/components/tenant-card-subscriptions";
import { TenantDebiCheckRequests } from "@/components/tenant-debicheck-requests";
import { TenantPaymentRequests } from "@/components/tenant-payment-requests";
import { tenantLoginHint } from "@/lib/tenant-login-hint";
import { packageItems } from "@/lib/tenant-merchandise";
import { tenantIdentityMessage, type TenantIdentity } from "@/lib/tenant-identity-presentation";

type PortalData = {
  debitOrders?: { id: string; kind: string; unitId: string | null; accountId: string | null; mandate: { id: string; reference: string; status: string; signedPdfSha256: string | null } | null }[];
  onboarding?: { reservationId: string; ready: boolean; paidAmount: number; requiredAmount: number; startDate: string | null; blockers: string[]; mandateStatus: string | null }[];
  testPayments?: { id: string; accountId: string; amount: string; currency: string; status: string }[];
  units: { key: string; unitId: string; number: string; facilityName: string; accountId: string | null; status: string; accessState?: string; reservations: { id: string; publicReference: string | null; identityDocument?: TenantIdentity | null; packageSelection: null | { packageName: string; status: string; priceSnapshot: string; itemsSnapshot: { name: string; quantity: number }[]; fulfilledAt: string | null } }[] }[];
  accounts: { id: string; accountNumber: string; balance: string | null; financialReviewRequired?: boolean; currency: string; tenancy: null | { id: string; status: string; facility: { name: string }; occupancies: { unit: { id: string; number: string } }[] } }[];
  documents: { id: string; type: string; createdAt: string; reference: string | null; format: "PDF" | "HTML"; tenancy: { accountId: string } }[];
  agreements: { id: string; signedAt: string; reservation: { id: string; publicReference: string | null; unitId: string; convertedTenancy: { accountId: string } | null } }[];
  merchandiseRequests: { id: string; unitKey: string; unitId: string; items: unknown; total: string; createdAt: string; task: { status: string } }[];
  payments: { id: string; accountId: string; amount: string; currency: string; processedAt: string | null; createdAt: string; account: { accountNumber: string } }[];
  expiresAt: string;
};
const currency = (amount: string, code = "ZAR") => new Intl.NumberFormat("en-ZA", { style: "currency", currency: code }).format(Number(amount));

export function TenantPortal({ organisation, initialAccount, initialFrom, initialTo, initialBooking, prepareForMoveIn = false }: { organisation: string; initialAccount?: string; initialFrom?: string; initialTo?: string; initialBooking?: string; prepareForMoveIn?: boolean }) {
  const today = southAfricaDateKey(new Date());
  const [data, setData] = useState<PortalData | null>(null), [checking, setChecking] = useState(true);
  const [email, setEmail] = useState(""), [code, setCode] = useState(""), [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [accountId, setAccountId] = useState(initialAccount ?? "");
  const [unitKey, setUnitKey] = useState("");
  const [from, setFrom] = useState(initialFrom && /^\d{4}-\d{2}-\d{2}$/.test(initialFrom) ? initialFrom : `${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(initialTo && /^\d{4}-\d{2}-\d{2}$/.test(initialTo) ? initialTo : today);
  const [statement, setStatement] = useState<AccountStatementData | null>(null);
  const statementRequest = useRef(0);
  const loginHint = useRef<string | undefined>(undefined);
  const photoSection = useRef<HTMLDivElement>(null), arrivalFocused = useRef(false);
  function clearStatement() { statementRequest.current++; setStatement(null); }
  async function openMandate(id: string, kind: string) {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/tenant/debit-order", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, kind }) });
      const payload = await response.json();
      if (!response.ok || !payload.data?.setupUrl) throw new Error(payload.error || "Your mandate setup is unavailable.");
      window.location.assign(payload.data.setupUrl);
    } catch (error) { setError(error instanceof Error ? error.message : "Please retry mandate setup."); }
    finally { setBusy(false); }
  }
  async function loadStatement(url: string) {
    const version = ++statementRequest.current;
    const result = await request(url);
    if (version === statementRequest.current) setStatement(result.data);
  }
  async function request(url: string, body?: unknown) {
    const response = await fetch(url, { cache: "no-store", ...(body !== undefined ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
    const payload = await response.json();
    if (!response.ok) { if (response.status === 401 && !url.includes("/auth/")) { setData(null); setStatement(null); setCodeSent(false); setUnitKey(""); } throw new Error(payload.error ?? "Something went wrong. Please try again."); }
    return payload;
  }
  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    if (fragment.has("email")) {
      const hint = tenantLoginHint(window.location.hash);
      loginHint.current = hint;
      fragment.delete("email");
      const rest = fragment.toString();
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${rest ? `#${rest}` : ""}`);
    }
  }, []);
  useEffect(() => {
    let disposed = false;
    fetch("/api/tenant/accounts", { cache: "no-store" }).then(async response => {
      if (response.status === 401) return;
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Your account is temporarily unavailable.");
      if (!disposed) { setData(payload.data); setAccountId(current => preferredTenantAccount(payload.data.accounts, current)); }
    }).catch(() => { if (!disposed) setError("We could not load your account. Please try again shortly."); }).finally(() => { if (!disposed) { setEmail(current => current || loginHint.current || ""); setChecking(false); } });
    return () => { disposed = true; };
  }, []);
  useEffect(() => {
    if (!data) return;
    const timer = setTimeout(() => { statementRequest.current++; setData(null); setStatement(null); setCodeSent(false); setUnitKey(""); setNotice("For your security, your session has ended. Sign in again when you are ready."); }, Math.max(0, new Date(data.expiresAt).getTime() - Date.now()));
    return () => clearTimeout(timer);
  }, [data]);
  async function act(work: () => Promise<void>) { setBusy(true); setError(""); setNotice(""); try { await work(); } catch (err) { setError(err instanceof Error ? err.message : "Please try again."); } finally { setBusy(false); } }
  // A booking reference only selects from the authenticated customer's returned units.
  const requestedBookingUnit = initialBooking ? data?.units?.find(unit => unit.reservations.some(reservation => reservation.publicReference === initialBooking)) : undefined;
  const missingBooking = Boolean(data && initialBooking && !requestedBookingUnit && !unitKey);
  const selectedUnit = missingBooking || unitKey === "other" || (!unitKey && !requestedBookingUnit && initialAccount && accountId === initialAccount && data?.accounts.some(account => account.id === initialAccount) && !data?.units?.some(unit => unit.accountId === initialAccount)) ? undefined : data?.units?.find(unit => unit.key === unitKey) ?? requestedBookingUnit ?? data?.units?.find(unit => unit.accountId === accountId) ?? data?.units?.[0];
  useEffect(() => {
    if (!data) { arrivalFocused.current = false; return; }
    if (!prepareForMoveIn || missingBooking || arrivalFocused.current || !photoSection.current) return;
    photoSection.current.focus({ preventScroll: true });
    photoSection.current.scrollIntoView({ block: "start", behavior: "instant" });
    arrivalFocused.current = true;
  }, [data, prepareForMoveIn, missingBooking, selectedUnit?.key]);
  const effectiveAccountId = selectedUnit ? selectedUnit.accountId ?? "" : accountId;
  const statementUrl = `/api/tenant/accounts/${encodeURIComponent(effectiveAccountId)}/statement?${new URLSearchParams({ from, to })}`;
  const selectedAccount = data?.accounts.find(account => account.id === effectiveAccountId);
  const hasTestPayment = data?.testPayments?.some(payment => payment.accountId === effectiveAccountId) ?? false;
  const balanceUnavailable = selectedAccount?.financialReviewRequired || selectedAccount?.balance == null;
  const selectedUnitId = selectedUnit?.unitId;
  const unitAgreements = data?.agreements.filter(item => selectedUnit ? selectedUnit.reservations.some(reservation => reservation.id === item.reservation.id) : item.reservation.convertedTenancy?.accountId === effectiveAccountId) ?? [];
  const unitDocuments = data?.documents.filter(item => item.tenancy.accountId === effectiveAccountId) ?? [];
  const hasSignedAgreement = unitAgreements.length > 0 || unitDocuments.some(item => item.type === "LEASE_AGREEMENT");
  const unitPayments = data?.payments.filter(item => item.accountId === effectiveAccountId) ?? [];
  const moveInDate = data?.onboarding?.find(item => selectedUnit?.reservations.some(reservation => reservation.id === item.reservationId))?.startDate;
  return <main className={`tenant-portal${data ? " is-signed-in" : ""}`}>
    <header className="tenant-header"><Image src="/brand/stor24-logo-official-email-20260909.svg" width={183} height={48} alt="STOR24" priority unoptimized /><span>MY STOR24</span>{data && <button onClick={() => void act(async () => { await request("/api/tenant/auth/logout", {}); setData(null); setStatement(null); setCodeSent(false); setUnitKey(""); setCode(""); })} disabled={busy}><LogOut size={16} /> Sign out</button>}</header>
    <div className="tenant-body">
      {checking ? <p role="status">Opening your secure space…</p> : !data ? <div className="tenant-entry">
        <section className="tenant-entry-story" aria-label="Welcome to My STOR24">
          <div className="tenant-entry-copy"><span className="tenant-eyebrow">LIFE HAPPENS. WE’VE GOT ROOM.</span><h1>Your space.<br /><span>Less admin.</span><br />More living.</h1><p>Everything for your STOR24 account, neatly packed into one place.</p></div>
          <Image className="tenant-entry-art" src="/brand/stor24-storage-unit-hero.png" width={1536} height={1024} alt="STOR24 storage unit with an orange door and neatly packed moving boxes" priority />
          <div className="tenant-entry-caption"><span>SPACE FOR LIFE IN MOTION.</span><span>MY STOR24 ↗</span></div>
        </section>
        <section className="tenant-login tenant-card">
        <span className="tenant-eyebrow">YOUR PERSONAL STOR24 SPACE</span><h2>{codeSent ? "Check your inbox." : prepareForMoveIn ? "Let’s get you move-in ready." : "Welcome back."}</h2><p>{codeSent ? "Pop in your six-digit code and you’re in." : prepareForMoveIn ? "Use the email from your booking to see your move-in steps and access photograph. Signing in does not activate entry." : "Let’s get you sorted. Sign in to find your statements, receipts and agreements."}</p>
        {!organisation ? <p role="alert">Please use the My STOR24 link supplied by your store. It identifies the organisation your account belongs to.</p> : <form onSubmit={event => { event.preventDefault(); void act(async () => {
          if (!codeSent) { const result = await request("/api/tenant/auth/start", { organisation, email }); setNotice(result.message); setCodeSent(true); }
          else { await request("/api/tenant/auth/verify", { code }); const result = await request("/api/tenant/accounts"); setData(result.data); setAccountId(preferredTenantAccount(result.data.accounts, initialAccount)); setCode(""); }
        }); }}>
          <label>Email on your STOR24 account<input type="email" autoComplete="email" required value={email} disabled={codeSent} onChange={event => setEmail(event.target.value)} /></label>
          {!codeSent && <p className="tenant-email-help">You can change this email before requesting your sign-in code.</p>}
          {codeSent && <label>Your six-digit code<input autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={event => setCode(event.target.value)} /></label>}
          <button className="tenant-primary" disabled={busy}>{busy ? "One moment…" : codeSent ? "Open my account" : "Email me a sign-in code"}<ArrowRight size={18} /></button>
          {codeSent && <button type="button" disabled={busy} onClick={() => { setCodeSent(false); setCode(""); setNotice(""); }}>Use another email / request a new code</button>}
        </form>}
        <p className="tenant-security"><ShieldCheck size={17} /> Your code expires in 10 minutes. Never share it.</p>
        <div className="tenant-entry-benefits"><span><FileText size={18} /> Statements, without the paperwork.</span><span><Download size={18} /> Your documents, ready when you are.</span><span><ShieldCheck size={18} /> Your account. Your eyes only.</span></div>
      </section></div> : <>
        <div className="tenant-overview-heading"><div className="tenant-welcome"><span className="tenant-eyebrow">Welcome to your space</span><h1>Your space. Sorted.</h1><p>Everything for your storage, in one place.</p></div>
        {missingBooking && <p className="tenant-message" role="status">We couldn’t match this booking to your signed-in account. Choose the correct unit below, or sign in with the email used for your booking.</p>}
        <section className="tenant-unit-picker"><label className="tenant-account-switch">My units<select value={selectedUnit?.key ?? "other"} onChange={event => { const key = event.target.value; setUnitKey(key); const unit = data.units.find(item => item.key === key); setAccountId(unit?.accountId ?? (key === "other" ? data.accounts.find(account => !data.units.some(item => item.accountId === account.id))?.id ?? data.accounts[0]?.id ?? "" : "")); clearStatement(); setNotice(""); setError(""); }} disabled={busy}>{(data.units ?? []).map(unit => <option key={unit.key} value={unit.key}>Unit {unit.number} · {unit.facilityName} · {unit.status.replaceAll("_", " ")}</option>)}<option value="other">Other account records</option></select></label></section></div>
        {selectedAccount && <section className="tenant-account-summary" aria-label="Selected account">
          <div className="tenant-account-main"><span className="tenant-eyebrow">YOUR STOR24 SPACE</span><h2>{selectedUnit ? `${selectedUnit.facilityName} · Unit ${selectedUnit.number}` : tenantAccountLabel(selectedAccount)}</h2><div className="tenant-overview-facts">
              <span><KeyRound size={18} aria-hidden="true" /><span><small>Record status</small>{selectedUnit?.key.startsWith("reservation:") ? `Booking · ${selectedUnit.status.toLowerCase().replaceAll("_", " ")}` : selectedAccount.tenancy?.status.toLowerCase().replaceAll("_", " ") ?? "Account only"}</span></span>
              <span><CalendarDays size={18} aria-hidden="true" /><span><small>Agreed move-in</small>{moveInDate ? formatSouthAfricaDate(moveInDate) : "Contact your store"}</span></span>
              <span><FileText size={18} aria-hidden="true" /><span><small>Agreement</small>{hasSignedAgreement ? "Signed agreement saved" : "See your documents"}</span></span>
            </div><details className="tenant-account-reference"><summary>Account reference</summary><p>{selectedAccount.accountNumber}</p></details>
            {!selectedUnit && data.accounts.length > 1 && <label className="tenant-account-switch">Other account records <span>Historical and unassigned records are retained.</span><select value={accountId} disabled={busy} onChange={event => { setAccountId(event.target.value); clearStatement(); setNotice(""); setError(""); }}>{data.accounts.map((account, index) => <option key={account.id} value={account.id}>{index + 1}. {tenantAccountLabel(account)} · {account.accountNumber}</option>)}</select></label>}
          </div>
          <div className="tenant-balance-panel"><span>{Number(selectedAccount.balance) < 0 ? "Account credit" : Number(selectedAccount.balance) > 0 ? "Recorded balance due" : "Account balance"}</span><strong>{balanceUnavailable ? "Under review" : currency(String(Math.abs(Number(selectedAccount.balance))), selectedAccount.currency)}</strong><p>{balanceUnavailable ? "The store must complete reconciliation before a balance can be shown." : Number(selectedAccount.balance) < 0 ? "Credit recorded on this account." : "Your current recorded account balance."}</p>{hasTestPayment && <p>Test payments are excluded from this balance. R0 does not confirm that your booking is paid.</p>}<a href="#tenant-statements">View statements <ArrowRight size={16} /></a></div>
        </section>}
        {!data.accounts.length && <p>No billing account is available yet. Your signed agreements, if available, are below.</p>}
        <nav className="tenant-section-nav" aria-label="Your account sections">
          {selectedUnit && <a href="#tenant-move-in"><KeyRound size={18} aria-hidden="true" />Move-in</a>}
          {!!effectiveAccountId && <a href="#tenant-statements"><Wallet size={18} aria-hidden="true" />Statements</a>}
          {selectedUnit && <a href="#tenant-supplies"><Package size={18} aria-hidden="true" />Supplies</a>}
          <a href="#tenant-documents"><FileText size={18} aria-hidden="true" />Documents</a>
        </nav>
        <div className="tenant-workspace"><div className="tenant-main-column">
        {selectedUnit && <section className="tenant-card tenant-move-in" aria-label="Your move-in" id="tenant-move-in">
          <div className="tenant-section-title"><KeyRound size={21} aria-hidden="true" /><h2>Your move-in</h2></div>
          {selectedUnit.reservations.map(reservation => { const identity = tenantIdentityMessage(reservation.identityDocument); return <div className="tenant-identity-status" role="status" key={reservation.id}>
            <h3>{identity.title}</h3><p>{identity.detail}</p>
            {reservation.identityDocument && <p>Upload received {formatSouthAfricaDate(reservation.identityDocument.acknowledgedAt)}{reservation.identityDocument.reviewedAt ? ` · Reviewed ${formatSouthAfricaDate(reservation.identityDocument.reviewedAt)}` : ""}</p>}
            {selectedUnit.reservations.length > 1 && <small>{reservation.publicReference}</small>}
          </div>; })}
          {!!selectedUnit.reservations.length && <button className="tenant-secondary" disabled={busy} onClick={() => void act(async () => { const result = await request("/api/tenant/accounts"); setData(result.data); })}>Refresh move-in status</button>}
          {data.onboarding?.filter(item => selectedUnit.reservations.some(r => r.id === item.reservationId)).map(item => <div className="tenant-move-in-readiness" key={item.reservationId}>
            <h3>{item.ready ? "Ready for key collection" : "Before key collection"}</h3>
            <p>Your signed agreement is saved. No new signature is needed.</p>
            <p>{currency(String(item.paidAmount))} verified towards {currency(String(item.requiredAmount))}. Agreed move-in: {item.startDate ?? "Awaiting confirmation"}.</p>
            {item.mandateStatus && <p>Debit-order mandate: {item.mandateStatus.replaceAll("_", " ")}. This is separate from payment; collections are not enabled.</p>}
            {!!item.blockers.length && <ul>{item.blockers.map(blocker => <li key={blocker}>{blocker.replace(" Open Identity review.", "")}</li>)}</ul>}
          </div>)}
          <p className="tenant-precinct-status"><ShieldCheck size={20} aria-hidden="true" /><span><strong>Precinct access</strong>{selectedUnit.accessState === "ACTIVE" ? "Recorded as active. Contact your store if you have difficulty entering." : ["REVOKED", "SUSPENDED", "BLOCKED"].includes(selectedUnit.accessState ?? "") ? "Not active. Contact your store to confirm your access arrangements." : "Not yet active. Our team will confirm activation as part of your move-in."}</span></p>
          {(!!selectedUnit.reservations.length || Boolean(selectedAccount?.tenancy && unitDocuments.some(d=>d.type==="LEASE_AGREEMENT"))) && <details className="tenant-photo-details" open={prepareForMoveIn || undefined}><summary><span>Access photograph<small>Upload guidance and photo status</small></span><ChevronDown size={18} aria-hidden="true" /></summary><div id="access-photo" className="tenant-photo-destination" ref={photoSection} tabIndex={-1} aria-label={`Access photograph for Unit ${selectedUnit.number}`}>
            {selectedAccount?.tenancy && unitDocuments.some(d=>d.type==="LEASE_AGREEMENT") ? <TenantFacePhoto tenancyId={selectedAccount.tenancy.id} /> : selectedUnit.reservations.map(reservation => <TenantFacePhoto key={reservation.id} reservationId={reservation.id} />)}
            {selectedUnit.reservations.map(reservation => <AdditionalAccessPeople key={reservation.id} reservationId={reservation.id} />)}
          </div></details>}
        </section>}
{selectedAccount?.tenancy && <TenantCardSubscriptions key={selectedAccount.id} accountId={selectedAccount.id} />}
{selectedAccount?.tenancy && <TenantDebiCheckRequests key={selectedAccount.id} accountId={selectedAccount.id} />}
{selectedAccount?.tenancy && <TenantPaymentRequests key={"payment-requests:"+selectedAccount.id} accountId={selectedAccount.id} />}
<div id="tenant-supplies">        {selectedUnit && <TenantPurchases unitKey={selectedUnit.key} unitId={selectedUnit.unitId} unitNumber={selectedUnit.number} accountId={selectedUnit.accountId} canShop={selectedUnit.status === "ACTIVE" && !!selectedUnit.accountId} bookingPackages={selectedUnit.reservations} hasTestPayment={hasTestPayment} />}
        {selectedUnit && data.merchandiseRequests.some(item => item.unitId === selectedUnit.unitId && (item.unitKey === selectedUnit.key || selectedUnit.reservations.some(reservation => item.unitKey === `reservation:${reservation.id}`))) && <details className="tenant-card"><summary>Earlier supply requests</summary><h3>Earlier requests — not paid orders</h3>{(data.merchandiseRequests ?? []).filter(item => item.unitId === selectedUnit.unitId && (item.unitKey === selectedUnit.key || selectedUnit.reservations.some(reservation => item.unitKey === `reservation:${reservation.id}`))).map(item => <article key={item.id} className="tenant-request"><strong>{currency(item.total)} · {formatSouthAfricaDate(item.createdAt)}</strong><p>Store follow-up: {item.task.status.replaceAll("_", " ").toLowerCase()}. This is a request, not a payment receipt.</p><ul>{packageItems(item.items).map((product, index) => <li key={index}>{product.quantity} × {product.name}</li>)}</ul><small>Reference {item.id}</small></article>)}</details>}
</div>
        </div><div className="tenant-side-column">
        {!!effectiveAccountId && <section className="tenant-card" id="tenant-statements"><div className="tenant-section-title"><Wallet size={21} aria-hidden="true" /><h2>Your statements</h2></div>{hasTestPayment && <p className="tenant-test-note" role="status">This account has test payment activity. Statements show real recorded transactions only; sandbox payments and booking estimates are excluded. ID verification does not turn a test payment into a real receipt.</p>}<p>For the selected account. Choose a period to view, download or email a secure link.</p><form className="tenant-filters" onSubmit={event => { event.preventDefault(); void act(() => loadStatement(statementUrl)); }}><label>From<input type="date" disabled={busy} value={from} onChange={event => { setFrom(event.target.value); clearStatement(); }} required /></label><label>To<input type="date" disabled={busy} min={from} value={to} onChange={event => { setTo(event.target.value); clearStatement(); }} required /></label><button className="tenant-primary" disabled={busy}>View statement</button></form>
          {statement && <><div className="tenant-downloads"><a href={`${statementUrl}&format=pdf`}><Download size={17} /> Download PDF</a><button disabled={busy} onClick={() => void act(async () => setNotice((await request(`/api/tenant/accounts/${encodeURIComponent(effectiveAccountId)}/statement`, { from, to })).message))}><Mail size={17} /> Email secure link to me</button></div><p>Opening: <strong>{currency(statement.openingBalance, statement.currency)}</strong> · Closing: <strong>{currency(statement.closingBalance, statement.currency)}</strong></p><div className="tenant-table" tabIndex={0} role="region" aria-label="Statement transactions"><table><thead><tr><th>Date</th><th>Description</th><th>Debit</th><th>Credit</th><th>Balance</th></tr></thead><tbody>{statement.rows.map(row => <tr key={row.id}><td>{formatSouthAfricaDate(row.date)}</td><td>{row.description}</td><td>{currency(row.debit, statement.currency)}</td><td>{currency(row.credit, statement.currency)}</td><td>{currency(row.balance, statement.currency)}</td></tr>)}</tbody></table></div>{!statement.rows.length && <p>{hasTestPayment ? "No real transactions in this period. Your test payment activity is shown separately below." : "No transactions in this period."}</p>}</>}
          {statement && <p className="tenant-scroll-hint">Swipe the transaction table sideways to see debit, credit and balance. The PDF shows all columns together.</p>}
        </section>}
        {data.testPayments?.some(p => p.accountId === effectiveAccountId) && <section className="tenant-card tenant-test-activity"><h2>Test payment activity</h2><p>Sandbox payments are testing records. They are not rent receipts and do not authorise key collection.</p>{data.testPayments.filter(p => p.accountId === effectiveAccountId).map(p => <p key={p.id}>{currency(p.amount, p.currency)} · {p.status === "TEST_SUCCEEDED" || p.status === "SUCCEEDED" ? "Test verified" : "Test pending"}</p>)}</section>}
        {data.accounts.find(a => a.id === effectiveAccountId)?.financialReviewRequired && <p role="status" className="tenant-card">Historical test entries need reconciliation. The account balance and financial statements are unavailable until the store completes this review.</p>}

        <section className="tenant-card" id="tenant-documents"><div className="tenant-section-title"><FileText size={21} aria-hidden="true" /><h2>{selectedUnitId ? "Documents for this unit" : "Documents for this account"}</h2></div><p>Signed agreements, issued invoices and statements, and payment receipts for your selection.</p>
          {data.debitOrders?.filter(item => item.accountId ? item.accountId === effectiveAccountId : item.kind === "public" && unitAgreements.some(a => a.id === item.id)).map(item => <section key={`${item.kind}:${item.id}`} className="tenant-move-in-readiness" aria-label="Debit-order bank mandate"><h3>Separate debit-order bank mandate</h3><p>{item.mandate?.status === "SIGNED" ? item.mandate.signedPdfSha256 ? "Signed mandate confirmed and attached." : "Mandate signed; its PDF is still being retrieved." : "Your storage agreement is signed. Complete your separate bank authority before debit-order setup is complete."}</p><button className="tenant-primary" disabled={busy} onClick={() => void openMandate(item.id, item.kind)}>{item.mandate ? "Review bank mandate and confirmation" : "Set up and sign my bank mandate"}</button>{item.mandate?.signedPdfSha256 && <a href={`/api/tenant/documents/mandate/${item.mandate.id}`}>Download signed debit-order mandate PDF</a>}<p>A mandate is separate from payment confirmation and access activation.</p></section>)}
          <div className="tenant-document-list">
          {unitAgreements.map(item => <a key={item.id} href={`/api/tenant/documents/agreement/${item.id}`}><FileText size={20} /><span>Signed agreement<small>{item.reservation.publicReference} · {formatSouthAfricaDate(item.signedAt)}</small></span><Download size={18} /></a>)}
          {unitDocuments.map(item => <a key={item.id} href={`/api/tenant/documents/issued/${item.id}`}><FileText size={20} /><span>{item.type === "LEASE_AGREEMENT" ? "Signed lease agreement" : item.type === "INVOICE" ? "Invoice" : "Statement"}{item.reference && ` · ${item.reference}`}<small>{formatSouthAfricaDate(item.createdAt)} · {item.format || (item.type === "LEASE_AGREEMENT" ? "PDF" : "HTML")}</small></span><Download size={18} /></a>)}
          {unitPayments.map(item => <a key={item.id} href={`/api/tenant/documents/receipt/${item.id}`}><FileText size={20} /><span>Payment receipt · {currency(item.amount, item.currency)}<small>{formatSouthAfricaDate(item.processedAt ?? item.createdAt)} · {item.account.accountNumber}</small></span><Download size={18} /></a>)}
          {!unitDocuments.length && !unitAgreements.length && !unitPayments.length && <p>No documents are linked to this selection yet.</p>}
        </div></section>
        </div></div>
      </>}
      {error && <p className="tenant-message tenant-error" role="alert">{error}</p>}{notice && <p className="tenant-message" role="status">{notice}</p>}
      <footer className="tenant-footer"><ShieldCheck size={16} /><span>Private by design. Sessions end after 30 minutes.<br />Need a hand? <a href="https://stor24.co.za/contact">Contact your STOR24 store.</a></span></footer>
    </div>
  </main>;
}
