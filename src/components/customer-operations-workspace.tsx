"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { customerReadSchema } from "@/lib/customer-read-schema";
import Link from "next/link";
import { leadSourceLabel } from "@/lib/lead-sources";
import { Download, Pencil, Plus, Search, UserRound, X } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatusPill } from "@/components/status-pill";
import { StaffFollowups } from "@/components/staff-followups";
import { TestCustomerCleanup } from "@/components/test-customer-cleanup";
import { CustomerHistory } from "@/components/customer-history";
import { CustomerSavedDocuments } from "@/components/customer-saved-documents";

type Contact = Record<string, string>;
type Tenancy = { mandateSession?: { mandate: { id: string; reference: string; status: string; signedPdfSha256: string | null } | null } | null; id: string; status: string; handedOver: boolean; startDate: string; endDate: string | null; facility: { name: string }; account: { accountNumber: string; balance: string }; occupancies: { status: string; unit: { number: string; unitType: { name: string } } }[] };
type PublicLease = { id: string; status: string; version: string; paymentMethod: string; signedAt: string | null; signedPdfSha256: string | null; mandate?: { status: string; reference: string; signedPdfSha256: string | null } | null };
type Customer = { id: string; type: string; firstName: string | null; lastName: string | null; companyName: string | null; email: string | null; phone: string | null; identityRef: string | null; taxNumber: string | null; dateOfBirth: string | null; reservationArchivedAt?: string | null; billingAddress: Contact | null; alternateContact: Contact | null; workContact: Contact | null; emergencyContact: Contact | null; communicationConsent: { email?: boolean; sms?: boolean; phone?: boolean; whatsapp?: boolean } | null; notes: string | null; tenancies: Tenancy[]; leads: { id: string; stage: string; source: string; updatedAt: string }[]; reservations: { id: string; status: string; facility: { name: string }; unit: { number: string }; publicLease: PublicLease | null }[] };

const nameOf = (customer: Customer) => customer.companyName || [customer.firstName, customer.lastName].filter(Boolean).join(" ") || "Unnamed customer";
const isTenant = (customer: Customer) => customer.tenancies.some(tenancy => tenancy.handedOver && ["ACTIVE", "NOTICE_GIVEN"].includes(tenancy.status));
const value = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const record = (form: FormData, prefix: string, fields: string[]) => Object.fromEntries(fields.map((field) => [field, value(form, `${prefix}${field}`)]).filter(([, item]) => item));
const SOUTH_AFRICAN_LOCATIONS = {
  "Gauteng": [["Johannesburg", "2000"], ["Pretoria", "0002"], ["Midrand", "1685"], ["Randburg", "2194"], ["Sandton", "2196"], ["Centurion", "0157"], ["Soweto", "1804"], ["Benoni", "1501"]],
  "Western Cape": [["Cape Town", "8001"], ["Stellenbosch", "7600"], ["Paarl", "7646"], ["George", "6529"]],
  "KwaZulu-Natal": [["Durban", "4001"], ["Pietermaritzburg", "3201"]],
  "Eastern Cape": [["Gqeberha", "6001"], ["East London", "5201"]],
  "Free State": [["Bloemfontein", "9301"]],
  "Limpopo": [["Polokwane", "0700"]],
  "Mpumalanga": [["Mbombela", "1200"]],
  "North West": [["Rustenburg", "0300"]],
  "Northern Cape": [["Kimberley", "8301"]],
} satisfies Record<string, [string, string][]>;
const RELATIONSHIPS = ["Spouse", "Partner", "Parent", "Child", "Sibling", "Relative", "Friend", "Colleague", "Employer", "Employee", "Guardian", "Other"];

export function CustomerOperationsWorkspace({ initialCustomerId = "", initialFollowups = false, canDeleteTests = false }: { initialCustomerId?: string; initialFollowups?: boolean; canDeleteTests?: boolean }) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [search, setSearch] = useState("");
  const [customerTab, setCustomerTab] = useState(initialFollowups ? "followups" : "history");
  const [chooseCustomer, setChooseCustomer] = useState(false);
  const [editing, setEditing] = useState<Customer | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveBlocked, setSaveBlocked] = useState(false);
  const saveRequest = useRef<AbortController | null>(null);
  const uncertainSave = "We could not confirm whether the customer was saved. Review customer records before trying again. After checking, reload this page to start another save.";
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [readBusy, setReadBusy] = useState(true);
  const [readError, setReadError] = useState("");
  const [readAccess, setReadAccess] = useState<"signed-out" | "denied" | null>(null);
  const readRequest = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    readRequest.current?.abort();
    const controller = new AbortController(); readRequest.current = controller;
    setReadBusy(true); setReadError(""); setReadAccess(null); setCustomers([]); setEditing(null);
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch("/api/v1/leasing/customers", { cache: "no-store", signal: controller.signal });
      if (readRequest.current !== controller) return;
      if (response.status === 401 || response.status === 403) {
        setReadAccess(response.status === 401 ? "signed-out" : "denied");
        setReadError(response.status === 401 ? "Your session has ended. Sign in again to view customer records." : "Customer access is unavailable. Please contact your administrator if you require access."); return;
      }
      if (!response.ok) throw new Error("CUSTOMER_READ_FAILED");
      const payload = customerReadSchema.parse(await response.json());
      if (readRequest.current !== controller) return;
      if (controller.signal.aborted) throw new Error("CUSTOMER_READ_TIMEOUT");
      setCustomers(payload.data);
      setSelectedId(current => payload.data.some(c => c.id === current && (isTenant(c) || c.id === initialCustomerId)) ? current : payload.data.some(c => c.id === initialCustomerId) ? initialCustomerId : payload.data.find(isTenant)?.id ?? "");
    } catch {
      if (readRequest.current === controller) setReadError("Customer records could not be loaded. Reload to try again.");
    } finally {
      clearTimeout(timeout);
      if (readRequest.current === controller) { readRequest.current = null; setReadBusy(false); }
    }
  }, [initialCustomerId]);
  useEffect(() => { const timer = setTimeout(() => void load(), 0); return () => { clearTimeout(timer); readRequest.current?.abort(); readRequest.current = null; }; }, [load]);
  const selected = customers.find((customer) => customer.id === selectedId) ?? null;
  const visible = useMemo(() => customers.filter((customer) => isTenant(customer) && `${nameOf(customer)} ${customer.email ?? ""} ${customer.phone ?? ""} ${customer.identityRef ?? ""}`.toLowerCase().includes(search.toLowerCase())), [customers, search]);
  const activeTenants = customers.filter(isTenant).length;

  async function saveCustomer(form: FormData) {
    if (saveRequest.current || saveBlocked) return;
    const current = editing === "new" ? null : editing;
    const payload = {
      type: value(form, "type"), firstName: value(form, "firstName") || undefined, lastName: value(form, "lastName") || undefined, companyName: value(form, "companyName") || undefined,
      email: value(form, "email") || undefined, phone: value(form, "phone") || undefined, identityRef: value(form, "identityRef") || undefined, taxNumber: value(form, "taxNumber") || undefined, dateOfBirth: value(form, "dateOfBirth") || undefined,
      billingAddress: record(form, "address_", ["line1", "line2", "city", "province", "postalCode", "country"]), alternateContact: record(form, "alternate_", ["name", "phone", "email", "relationship"]), workContact: record(form, "work_", ["company", "contact", "phone", "email"]), emergencyContact: record(form, "emergency_", ["name", "phone", "relationship"]),
      communicationConsent: { email: form.get("consentEmail") === "on", sms: form.get("consentSms") === "on", phone: form.get("consentPhone") === "on", whatsapp: form.get("consentWhatsapp") === "on", recordedAt: new Date().toISOString(), source: "STAFF_RECORDED" }, notes: value(form, "notes") || undefined,
    };
    const controller = new AbortController(); saveRequest.current = controller;
    setBusy(true); setError(""); setNotice("");
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch("/api/v1/leasing/customers", { method: current ? "PATCH" : "POST", signal: controller.signal, headers: { "content-type": "application/json" }, body: JSON.stringify(current ? { id: current.id, data: payload } : payload) });
      if ([400, 401, 403, 404, 409, 422].includes(response.status)) {
        setError(response.status === 401 ? "Your session has ended. Sign in again before saving." : response.status === 403 ? "You do not have permission to save customer details. Please contact your administrator." : "The customer was not saved. Review your details and try again."); return;
      }
      if (!response.ok) throw new Error("CUSTOMER_SAVE_UNCERTAIN");
      const result = await response.json();
      const saved = result?.data;
      const same = (actual: unknown, expected: unknown): boolean => {
        if (expected && typeof expected === "object") return !!actual && typeof actual === "object" && Object.keys(actual).length === Object.keys(expected).length && Object.entries(expected).every(([key, item]) => same((actual as Record<string, unknown>)[key], item));
        return actual === expected;
      };
      if (controller.signal.aborted || !saved || typeof saved.id !== "string" || !saved.id || (current && saved.id !== current.id) || !Object.entries(payload).every(([key, expected]) => expected === undefined || (key === "dateOfBirth" ? typeof saved[key] === "string" && saved[key].slice(0, 10) === expected : same(saved[key], expected)))) throw new Error("CUSTOMER_CONFIRMATION_INVALID");
      setEditing(null); setNotice(current ? "Customer details updated." : "Customer created."); await load(); setSelectedId(saved.id);
    } catch { setSaveBlocked(true); setError(uncertainSave); }
    finally { clearTimeout(timer); saveRequest.current = null; setBusy(false); }
  }

  return <div className="page-stack customers-workspace customer-workspace"><PageHeader eyebrow="Operations centre" title="Tenants" description="People appear in the tenant list after their move-in and key handover are confirmed. Lead records remain available from Lead to lease." action={<div className="form-actions"><button className="button button-secondary customer-refresh" aria-label={readBusy ? "Loading customer records…" : "Reload customer records"} disabled={readBusy || busy} onClick={() => void load()}>Refresh</button>{canDeleteTests ? <TestCustomerCleanup customers={customers.map(c => ({ id: c.id, name: nameOf(c), contact: c.email || c.phone || "", archived: !!c.reservationArchivedAt }))} disabled={readBusy || !!readError || busy} onDeleted={load}/> : null}<Link href="/operations/accounts/training" className="button button-secondary">Training balances</Link><Link href="/operations/move-in" className="button button-secondary">Move in</Link><button className="button button-primary" disabled={readBusy || !!readError || busy} onClick={() => { setEditing("new"); setError(""); }}><Plus size={16}/>Add customer</button></div>}/>
    {error && !editing ? <p className="form-error">{error}</p> : null}{notice ? <p className="form-success">{notice}</p> : null}
    {readError ? <div role="alert"><p>{readError}</p>{readAccess === "signed-out" ? <Link className="button button-primary" href="/login?next=%2Ftenants">Sign in again</Link> : null}</div> : null}
    {!readBusy && !readError ? <><section className="summary-strip">{[["Active tenants", activeTenants]].map(([label, count]) => <div className="summary-cell" key={label}><span>{label}</span><strong>{count}</strong></div>)}</section>
    <section className="accounts-layout customer-workspace-layout"><aside className={"panel accounts-list customers-list" + (chooseCustomer || !selected ? " customer-picker-open" : "")}><label className="toolbar-search"><Search size={16}/><input placeholder="Search name, contact or ID" value={search} onChange={(event) => setSearch(event.target.value)}/></label>{visible.map((customer) => <button type="button" className={selectedId === customer.id ? "account-list-row active" : "account-list-row"} onClick={() => { setSelectedId(customer.id); setCustomerTab("history"); setChooseCustomer(false); }} key={customer.id}><span><strong>{nameOf(customer)}</strong><small>{customer.phone || customer.email || "No contact details"}</small></span><span className="customer-record-ref">{customer.id.slice(-6).toUpperCase()}</span></button>)}{!visible.length ? <p className="empty-cell">No tenants found. Lead records remain in Lead to lease.</p> : null}</aside>
      <article className="panel panel-spacious customer-detail">{selected ? <><div className="customer-profile-heading"><div className="customer-profile-identity"><span className="customer-avatar" aria-hidden="true">{nameOf(selected).split(" ").map(v => v[0]).slice(0,2).join("").toUpperCase()}</span><div><p className="eyebrow">{isTenant(selected) ? (selected.type === "BUSINESS" ? "Business tenant" : "Individual tenant") : "Lead contact"} · Ref {selected.id.slice(-6).toUpperCase()}</p><h2>{nameOf(selected)}</h2><p className="panel-subtitle">{selected.email || "No email"} · {selected.phone || "No phone"}</p></div></div><div className="customer-profile-actions"><button type="button" className="button button-secondary customer-picker-toggle" onClick={() => setChooseCustomer(!chooseCustomer)}>Choose customer</button><button className="button button-secondary" onClick={() => { setEditing(selected); setError(""); }}><Pencil size={15}/>Edit details</button></div></div>
        <nav className="customer-profile-tabs" aria-label="Customer sections">{[["history","History & notes"],["followups","Follow-ups"],["details","Contact details"],["bookings","Bookings & units"],["documents","Documents"]].map(([key,label]) => <button type="button" key={key} aria-current={customerTab === key ? "page" : undefined} onClick={() => setCustomerTab(key)}>{label}</button>)}</nav>
        <div className="customer-profile-tab" hidden={customerTab !== "history"}><CustomerHistory key={selected.id} customerId={selected.id}/></div>
        <div className="customer-profile-tab" hidden={customerTab !== "followups"}><StaffFollowups key={selected.id} fixedCustomerId={selected.id}/></div>
        <div className="customer-profile-tab" hidden={customerTab !== "details"}>
        <div className="customer-record-grid"><Info title="Identity"><Line label="SA ID / passport" text={selected.identityRef}/><Line label="Date of birth" text={selected.dateOfBirth ? new Date(selected.dateOfBirth).toLocaleDateString("en-ZA") : null}/><Line label="Tax number" text={selected.taxNumber}/></Info><Info title="Primary address"><Line label="Address" text={[selected.billingAddress?.line1, selected.billingAddress?.line2].filter(Boolean).join(", ")}/><Line label="Location" text={[selected.billingAddress?.city, selected.billingAddress?.province, selected.billingAddress?.postalCode].filter(Boolean).join(", ")}/><Line label="Country" text={selected.billingAddress?.country}/></Info><Info title="Alternate contact"><Line label="Name" text={selected.alternateContact?.name}/><Line label="Phone" text={selected.alternateContact?.phone}/><Line label="Relationship" text={selected.alternateContact?.relationship}/></Info><Info title="Emergency contact"><Line label="Name" text={selected.emergencyContact?.name}/><Line label="Phone" text={selected.emergencyContact?.phone}/><Line label="Relationship" text={selected.emergencyContact?.relationship}/></Info></div>
        <section className="customer-consent"><strong>Communication consent</strong><StatusPill tone={selected.communicationConsent?.email ? "positive" : "neutral"}>Email {selected.communicationConsent?.email ? "allowed" : "not allowed"}</StatusPill><StatusPill tone={selected.communicationConsent?.sms ? "positive" : "neutral"}>SMS {selected.communicationConsent?.sms ? "allowed" : "not allowed"}</StatusPill><StatusPill tone={selected.communicationConsent?.whatsapp ? "positive" : "neutral"}>WhatsApp {selected.communicationConsent?.whatsapp ? "allowed" : "not allowed"}</StatusPill><StatusPill tone={selected.communicationConsent?.phone ? "positive" : "neutral"}>Phone {selected.communicationConsent?.phone ? "allowed" : "not allowed"}</StatusPill></section>
        </div><div className="customer-profile-tab" hidden={customerTab !== "bookings"}><section className="customer-sales-links"><div><p className="eyebrow">SALES TO STORAGE</p><h3>Enquiries &amp; reservations</h3><p className="leads-caption">This customer record follows the enquiry through reservation and move-in.</p></div><Link className="button button-secondary" href={`/leads?customer=${encodeURIComponent(selected.id)}`}>View customer enquiries</Link><Link className="button button-primary" href={`/reservations?customer=${encodeURIComponent(selected.id)}`}>Select &amp; reserve a unit</Link>{selected.leads.map(lead=><Link className="leads-booking" key={lead.id} href={`/leads?lead=${encodeURIComponent(lead.id)}`}>{leadSourceLabel(lead.source)} · {lead.stage.replaceAll("_"," ")}</Link>)}{selected.reservations.map(r=><Link className="leads-booking" key={r.id} href="/reservations">{r.facility.name} · Unit {r.unit.number} · {r.status}</Link>)}</section>
        <h3>Tenancies and units</h3><div className="table-wrap"><table className="data-table"><thead><tr><th>Store</th><th>Unit</th><th>Status</th><th>Account</th><th>Balance</th></tr></thead><tbody>{selected.tenancies.length ? selected.tenancies.map((tenancy) => <tr key={tenancy.id}><td>{tenancy.facility.name}</td><td>{tenancy.occupancies[0]?.unit.number ?? "—"} · {tenancy.occupancies[0]?.unit.unitType.name ?? "—"}</td><td>{tenancy.status.replaceAll("_", " ")}</td><td>{tenancy.account.accountNumber}</td><td>R {Number(tenancy.account.balance).toLocaleString("en-ZA", { minimumFractionDigits: 2 })}</td></tr>) : <tr><td colSpan={5} className="empty-cell">No tenancy yet. Use Move In when the customer selects a unit.</td></tr>}</tbody></table></div>
        </div><div className="customer-profile-tab" hidden={customerTab !== "documents"}>
        {customerTab === "documents" && <CustomerSavedDocuments key={selected.id} customerId={selected.id} customerEmail={selected.email}/>}
        <h3>Signed booking agreements</h3><div className="table-wrap"><table className="data-table"><thead><tr><th>Store</th><th>Unit</th><th>Payment</th><th>Signed</th><th>Document</th></tr></thead><tbody>{selected.reservations.some((reservation) => reservation.publicLease?.status === "SIGNED") ? selected.reservations.filter((reservation) => reservation.publicLease?.status === "SIGNED").map((reservation) => <tr key={reservation.publicLease!.id}><td>{reservation.facility.name}</td><td>{reservation.unit.number}</td><td>{reservation.publicLease!.paymentMethod.replaceAll("_", " ")}</td><td>{reservation.publicLease!.signedAt ? new Date(reservation.publicLease!.signedAt).toLocaleString("en-ZA") : "—"}</td><td>{reservation.publicLease!.signedPdfSha256 ? <a className="button button-secondary" href={`/api/v1/public-leases/${reservation.publicLease!.id}/signed-pdf`}><Download size={14}/>Download signed PDF</a> : "Preparing PDF"}</td></tr>) : <tr><td colSpan={5} className="empty-cell">No signed booking agreement attached.</td></tr>}</tbody></table></div>
        <h3>Debit-order mandates</h3>{selected.tenancies.filter(t => t.mandateSession?.mandate).map(t => <div key={t.id} className="form-section"><p>{t.facility.name} · {t.mandateSession!.mandate!.reference} · {t.mandateSession!.mandate!.status.replaceAll("_", " ")}</p>{t.mandateSession!.mandate!.signedPdfSha256 ? <a className="button button-secondary" href={`/api/v1/debit-mandates/${t.mandateSession!.mandate!.id}/pdf`}><Download size={14}/>Download signed bank mandate</a> : <p>Signed bank mandate PDF not yet attached.</p>}<p>Stored separately from the signed storage agreement.</p></div>)}{selected.reservations.filter(r => r.publicLease?.mandate).map(r => <div key={r.id} className="form-section"><p>Unit {r.unit.number} · {r.publicLease!.mandate!.reference} · {r.publicLease!.mandate!.status.replaceAll("_", " ")}</p>{r.publicLease!.mandate!.signedPdfSha256 ? <a className="button button-secondary" href={`/api/v1/public-leases/${r.publicLease!.id}/mandate-pdf`}><Download size={14}/>Download signed mandate</a> : <p>Signed mandate PDF not yet attached.</p>}<p>Mandate status is separate from collection and move-in readiness.</p></div>)}
        </div></> : <div className="empty-state"><UserRound size={34}/><strong>No tenant selected</strong><p>People appear here after confirmed move-in. Open Lead to lease for enquiries.</p></div>}</article>
    </section>
    </> : null}
    {editing ? <CustomerDialog customer={editing === "new" ? null : editing} busy={busy} blocked={saveBlocked} review={() => void load()} error={saveBlocked ? uncertainSave : error} close={() => { if (!busy) setEditing(null); }} save={saveCustomer}/> : null}
  </div>;
}

function Info({ title, children }: { title: string; children: React.ReactNode }) { return <section><h3>{title}</h3>{children}</section>; }
function Line({ label, text }: { label: string; text?: string | null }) { return <div><span>{label}</span><strong>{text || "—"}</strong></div>; }
function CustomerDialog({ customer, busy, blocked, review, error, close, save }: { customer: Customer | null; busy: boolean; blocked: boolean; review: () => void; error: string; close: () => void; save: (data: FormData) => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.querySelector<HTMLInputElement>('input[name="firstName"]')?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  const address = customer?.billingAddress ?? {}; const alternate = customer?.alternateContact ?? {}; const work = customer?.workContact ?? {}; const emergency = customer?.emergencyContact ?? {};
  const [province, setProvince] = useState(address.province || "");
  const [city, setCity] = useState(address.city || "");
  const [postalCode, setPostalCode] = useState(address.postalCode || "");
  const cities = SOUTH_AFRICAN_LOCATIONS[province as keyof typeof SOUTH_AFRICAN_LOCATIONS] ?? [];
  const chooseProvince = (nextProvince: string) => { setProvince(nextProvince); setCity(""); setPostalCode(""); };
  const chooseCity = (nextCity: string) => { setCity(nextCity); setPostalCode(cities.find(([name]) => name === nextCity)?.[1] ?? ""); };
  return <div className="modal-backdrop"><div ref={dialog} onKeyDown={event => {
    if (event.key === "Escape" && !event.defaultPrevented && !busy) { event.preventDefault(); close(); }
    if (event.key !== "Tab") return;
    const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), a[href]')].filter(element => element.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }} className="modal-card customer-modal" role="dialog" aria-modal="true" aria-label={customer ? "Edit customer" : "Add customer"}><button className="modal-close" aria-label="Close customer profile" onClick={close}><X size={18}/></button><p className="eyebrow">CUSTOMER PROFILE</p><h2>{customer ? "Edit customer" : "Add customer"}</h2><p className="modal-copy">Start with contact details. Add billing, identity and additional contacts as the customer progresses to a lease.</p><form onSubmit={(event) => { event.preventDefault(); save(new FormData(event.currentTarget)); }} className="customer-form"><fieldset><legend>01 · Contact &amp; identity</legend><label>Customer type<select name="type" defaultValue={customer?.type ?? "INDIVIDUAL"}><option value="INDIVIDUAL">Individual</option><option value="BUSINESS">Business</option></select></label><Field name="firstName" label="First name" value={customer?.firstName}/><Field name="lastName" label="Last name" value={customer?.lastName}/><Field name="companyName" label="Company name" value={customer?.companyName}/><Field name="phone" label="Mobile / phone" value={customer?.phone}/><Field name="email" label="Email" type="email" value={customer?.email}/><Field name="identityRef" label="SA ID or passport number" value={customer?.identityRef}/><Field name="dateOfBirth" label="Date of birth" type="date" value={customer?.dateOfBirth?.slice(0,10)}/><Field name="taxNumber" label="Tax number" value={customer?.taxNumber}/></fieldset>
    <fieldset><legend>02 · Billing address</legend><Field name="address_line1" label="Street address" value={address.line1}/><Field name="address_line2" label="Address line 2" value={address.line2}/><SelectField name="address_province" label="Province" value={province} options={Object.keys(SOUTH_AFRICAN_LOCATIONS)} onChange={chooseProvince}/><SelectField name="address_city" label="City" value={city} options={cities.map(([name]) => name)} onChange={chooseCity} disabled={!province}/><label>Postal code<input name="address_postalCode" value={postalCode} onChange={(event) => setPostalCode(event.target.value)} inputMode="numeric"/></label><Field name="address_country" label="Country" value={address.country || "South Africa"}/></fieldset>
    <fieldset><legend>03 · Alternate contact</legend><Field name="alternate_name" label="Name" value={alternate.name}/><SelectField name="alternate_relationship" label="Relationship" value={alternate.relationship || ""} options={RELATIONSHIPS}/><Field name="alternate_phone" label="Phone" value={alternate.phone}/><Field name="alternate_email" label="Email" type="email" value={alternate.email}/></fieldset>
    <fieldset><legend>04 · Emergency &amp; work</legend><Field name="emergency_name" label="Emergency contact" value={emergency.name}/><SelectField name="emergency_relationship" label="Relationship" value={emergency.relationship || ""} options={RELATIONSHIPS}/><Field name="emergency_phone" label="Emergency phone" value={emergency.phone}/><Field name="work_company" label="Employer / company" value={work.company}/><Field name="work_contact" label="Work contact" value={work.contact}/><Field name="work_phone" label="Work phone" value={work.phone}/><Field name="work_email" label="Work email" type="email" value={work.email}/></fieldset>
    <fieldset className="customer-form-wide"><legend>Consent and notes</legend><label className="check-label"><input type="checkbox" name="consentEmail" defaultChecked={customer?.communicationConsent?.email}/><span>Email communication consent</span></label><label className="check-label"><input type="checkbox" name="consentSms" defaultChecked={customer?.communicationConsent?.sms}/><span>SMS communication consent</span></label><label className="check-label"><input type="checkbox" name="consentWhatsapp" defaultChecked={customer?.communicationConsent?.whatsapp}/><span>WhatsApp consent (customer explicitly agreed to receive Stor24 WhatsApp messages)</span></label><label className="check-label"><input type="checkbox" name="consentPhone" defaultChecked={customer?.communicationConsent?.phone}/><span>Phone communication consent</span></label><label className="customer-notes-input">Operational notes<textarea name="notes" rows={4} defaultValue={customer?.notes ?? ""}/></label></fieldset>
    {error ? <div role="alert" className="form-error customer-form-wide"><p>{error}</p>{blocked ? <button type="button" className="button button-secondary" onClick={review}>Review customer records</button> : null}</div> : null}<div className="form-actions customer-form-wide"><button type="button" className="button button-secondary" onClick={close}>Cancel</button><button className="button button-primary" disabled={busy || blocked}>{busy ? "Saving…" : "Save customer"}</button></div></form></div></div>;
}
function Field({ label, value: initial, ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue"> & { label: string; value?: string | null }) { return <label>{label}<input defaultValue={initial ?? ""} {...props}/></label>; }
function SelectField({ label, value, options, onChange, ...props }: { label: string; value: string; options: string[]; onChange?: (value: string) => void } & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "value" | "onChange">) {
  const choices = value && !options.includes(value) ? [value, ...options] : options;
  const optionElements = <><option value="">Select…</option>{choices.map((option) => <option value={option} key={option}>{option}</option>)}</>;
  return <label>{label}{onChange ? <select value={value} onChange={(event) => onChange(event.target.value)} {...props}>{optionElements}</select> : <select defaultValue={value} {...props}>{optionElements}</select>}</label>;
}
