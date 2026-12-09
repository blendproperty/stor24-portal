"use client";

import Image from "next/image";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";

type Person = { customerId: string; customerName: string; hasEmail?: boolean; personId: string | null; linkStatus: string | null; accessGrants?: { facilityId: string; status: string }[]; photo: { canSend?: boolean; id: string; version: number; status: string; consentAt: string; providerAcceptedAt: string | null; emailPhoto?: boolean; syntheticTest: boolean } | null };
type Facility = { id: string; name: string; emailPhotoEnabled?: boolean };

const photoLabels: Record<string, string> = {
  WAITING_REVIEW: "Photo awaiting review",
  SENDING: "Sending to HikCentral",
  PROVIDER_UNCERTAIN: "Provider result uncertain",
  PROVIDER_ACCEPTED: "Accepted by HikCentral",
  REJECTED: "New photo needed",
  EXPIRED: "Photo expired",
  WITHDRAWN: "Photo withdrawn",
  PROVIDER_REMOVED: "New photo needed",
  NOT_CAPTURED: "Not captured",
};
type AccessState = { eligible: boolean; approvalExpiresAt: string | null; syntheticTestActive: boolean; arrearsLocked: boolean; manuallyLocked: boolean; accessLocked: boolean; restorationReady: boolean; blockers: string[]; grants: { accessLevelId: string; status: string; grantedAt: string | null; revokedAt: string | null; lastError: string | null }[] };

export function HikCentralFaceCaptureWorkspace({ people, facilities, canSend, canSyntheticTest, emailPhotoBlockedReason }: { people: Person[]; facilities: Facility[]; canSend: boolean; canSyntheticTest: boolean; emailPhotoBlockedReason?: string }) {
  const selectedPanel = useRef<HTMLDivElement>(null);
  const [customerId, setCustomerId] = useState("");
  const [search, setSearch] = useState("");
  const [facilityId, setFacilityId] = useState(facilities[0]?.id ?? "");
  const [identityChecked, setIdentityChecked] = useState(false);
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [handoff, setHandoff] = useState<{ url: string; qr: string; expiresAt: string } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [emailStatus, setEmailStatus] = useState("");
  const [accessState, setAccessState] = useState<AccessState | null>(null);
  const [lockReason, setLockReason] = useState("");
  const [testReason, setTestReason] = useState("");
  const [testAcknowledged, setTestAcknowledged] = useState(false);
  const [virtualTest, setVirtualTest] = useState(false);
  const person = people.find(item => item.customerId === customerId);
  const canSendPhoto = canSend || Boolean(person?.photo?.canSend && !person.photo.syntheticTest);
  const linkNeedsReview = person && (["DUPLICATE_SUSPECTED", "SUPERSEDED"].includes(person.linkStatus ?? "") || (person.personId && person.linkStatus !== "ACTIVE"));
  const photoCanBeRequested = Boolean(person && !linkNeedsReview && (!person.photo || ["EXPIRED", "REJECTED", "WITHDRAWN", "PROVIDER_ACCEPTED", "PROVIDER_REMOVED"].includes(person.photo.status)));
  const storeEmailBlock = emailPhotoBlockedReason ?? (facilities.find(item => item.id === facilityId)?.emailPhotoEnabled ? undefined : "Email photo links are off for this store.");
  const emailHint = storeEmailBlock
    ?? (virtualTest ? "Finish or exit the virtual test before sending a customer email."
      : !person ? "Choose a customer to create and send their unique link."
      : !person.hasEmail ? "Save the customer’s email on their STOR24 record first."
        : !photoCanBeRequested ? "Resolve the current photo or identity review first."
          : "Sends a private, single-use link to the customer’s saved email. The link expires after 24 hours.");
  const visible = people.filter(item => item.customerId === customerId || item.customerName.toLowerCase().includes(search.toLowerCase())).slice(0, search.trim() ? 50 : 10);
  function accessLabel(item: Person) {
    const all = (item.accessGrants ?? []).filter(grant => grant.facilityId === facilityId);
    const grants = all.filter(grant => grant.status !== "REVOKED");
    if (grants.some(grant => grant.status === "REVIEW_REQUIRED")) return { text: "Needs review", tone: "warning" };
    if (grants.some(grant => grant.status === "LOCKED")) return { text: "Locked · manager restore", tone: "danger" };
    if (grants.some(grant => grant.status === "EXTERNAL")) return { text: "Manually assigned · review", tone: "warning" };
    if (grants.length === 2 && grants.every(grant => grant.status === "GRANTED")) return { text: "Assigned in HikCentral", tone: "success" };
    if (grants.length) return { text: "Partially assigned", tone: "warning" };
    if (all.some(grant => grant.status === "REVOKED")) return { text: "Access removed", tone: "danger" };
    return { text: "Not assigned", tone: "neutral" };
  }
  function selectCustomer(id: string) { setCustomerId(id); setAccessState(null); setHandoff(null); setPreview(null); setIdentityChecked(false); setReviewConfirmed(false); setLockReason(""); setTestReason(""); setTestAcknowledged(false); setVirtualTest(false); setError(""); setEmailStatus("");
    selectedPanel.current?.focus({ preventScroll: true });
    if (window.matchMedia("(max-width: 900px)").matches) selectedPanel.current?.scrollIntoView({ block: "start" });
  }
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => {
    if (!customerId || !facilityId) return;
    const controller = new AbortController();
    void fetch(`/api/v1/access/hikcentral-customer-access?${new URLSearchParams({ customerId, facilityId })}`, { cache: "no-store", signal: controller.signal }).then(response => response.ok ? response.json() : null).then(body => { if (body?.data) setAccessState(body.data); }).catch(() => {});
    return () => controller.abort();
  }, [customerId, facilityId]);

  async function checkAccess(action?: "restore" | "approve-visit" | "approve-test-visit" | "revoke-visit" | "manager-lock" | "manager-unlock") {
    if (!customerId || !facilityId) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/v1/access/hikcentral-customer-access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customerId, facilityId, action, photoMatchesId: action === "approve-visit" && reviewConfirmed, expectedPersonId: action === "approve-test-visit" ? person?.personId : undefined, reason: action === "approve-test-visit" ? testReason : lockReason }), cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw Error(body.error?.message ?? body.error ?? "Access could not be confirmed.");
      const readback = await fetch(`/api/v1/access/hikcentral-customer-access?${new URLSearchParams({ customerId, facilityId })}`, { cache: "no-store" });
      if (readback.ok) setAccessState((await readback.json()).data);
      if (action === "manager-lock" || action === "manager-unlock") setLockReason("");
      if (action === "approve-test-visit") { setTestReason(""); setTestAcknowledged(false); }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Access could not be confirmed."); }
    finally { setBusy(false); }
  }

  async function prepare() {
    if (!person || !facilityId) return;
    setBusy(true); setError(""); setHandoff(null);
    try {
      const response = await fetch("/api/v1/access/hikcentral-face", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "prepare", customerId, facilityId, version: person.photo?.version ?? 0, identityChecked: !virtualTest && identityChecked, syntheticTest: virtualTest, syntheticTestReason: virtualTest ? testReason : undefined, testAcknowledged: virtualTest && testAcknowledged }), cache: "no-store" });
      if (!response.headers.get("content-type")?.includes("application/json")) throw Error(`Photo preparation returned HTTP ${response.status}. Please wait a minute and retry.`);
      const body = await response.json(); if (!response.ok) throw Error(body.error?.message ?? body.error ?? "Could not prepare the customer photo screen.");
      const url = `https://stor24.co.za/walk-in/photo#capture=${body.data.token}`;
      setHandoff({ url, qr: await QRCode.toDataURL(url, { margin: 2, width: 240 }), expiresAt: body.data.expiresAt });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not prepare the customer photo screen."); }
    finally { setBusy(false); }
  }

  async function emailPhoto() {
    if (!person || !facilityId || virtualTest || storeEmailBlock || !person.hasEmail || !photoCanBeRequested) return;
    if (!window.confirm("Send a private photo request to the email saved for this customer? A new email replaces the previous private link.")) return;
    setBusy(true); setError(""); setEmailStatus(""); setHandoff(null);
    try {
      const response = await fetch("/api/v1/access/hikcentral-face", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "email-photo", customerId, facilityId, version: person.photo?.version ?? 0 }), cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw Error(body.error ?? "Could not send the photo request.");
      setEmailStatus("Photo link sent to the customer’s saved email. It expires in 24 hours or after one submission.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not send the photo request."); }
    finally { setBusy(false); }
  }

  async function openPhoto() {
    if (!person?.photo) return;
    setBusy(true); setError(""); setPreview(null); setReviewConfirmed(false);
    try {
      const query = new URLSearchParams({ id: person.photo.id, version: String(person.photo.version) });
      const response = await fetch(`/api/v1/access/hikcentral-face?${query}`, { cache: "no-store" });
      if (!response.ok) { const body = await response.json(); throw Error(body.error?.message ?? body.error ?? "Photo review unavailable."); }
      setPreview(URL.createObjectURL(await response.blob()));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Photo review unavailable."); }
    finally { setBusy(false); }
  }

  async function decide(action: "SEND" | "REJECT") {
    if (!person?.photo) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/v1/access/hikcentral-face", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, id: person.photo.id, version: person.photo.version, identityConfirmed: action === "SEND" && reviewConfirmed }), cache: "no-store" });
      if (!response.headers.get("content-type")?.includes("application/json")) throw Error(`HikCentral send returned HTTP ${response.status}. Refresh and check this person's photo and access status before trying again.`);
      const body = await response.json(); if (!response.ok) throw Error(body.error?.message ?? body.error ?? "HikCentral status could not be confirmed.");
      if (body.data?.accessStatus === "REVIEW_REQUIRED") { setError("HikCentral accepted the face, but automatic door assignment needs review. Refresh and check the access status before another upload."); return; }
      window.location.reload();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "HikCentral status could not be confirmed. Do not submit again before checking its person record."); }
    finally { setBusy(false); }
  }

  async function checkDeletedPerson() {
    if (!person?.personId || !facilityId) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/v1/access/hikcentral-person-link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reconcileDeleted", facilityId, customerId: person.customerId, expectedPersonId: person.personId }), cache: "no-store" });
      const body = await response.json().catch(() => null);
      if (!body) throw Error(`The portal could not confirm HikCentral's response (HTTP ${response.status}). Refresh the page and check John's status before trying again.`);
      if (!response.ok) throw Error(body.error?.message ?? "HikCentral person could not be reconciled.");
      window.location.reload();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "HikCentral person could not be reconciled."); }
    finally { setBusy(false); }
  }

  return <section id="face-capture" className="panel panel-spacious hikcentral-capture" aria-label="Capture a customer face for HikCentral">
    <div className="panel-heading"><div><h2>Customer photo requests</h2><p className="panel-subtitle">Find an individual prospect or tenant. Send a link for them to take their photo on their phone, or use the tablet at the counter.</p></div></div>
    <div className="face-customer-layout">
      <div className="face-customer-finder">
        <div className="field"><label htmlFor="face-customer-search">Find customer</label><input id="face-customer-search" type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search by name" /></div>
        <ul className="face-customer-results" aria-label={search.trim() ? "Matching customers" : "Recent customers"}>
          {visible.map(item => {
            const access = accessLabel(item);
            const status = item.photo?.status ?? "NOT_CAPTURED";
            return <li key={item.customerId}>
              <button type="button" aria-current={item.customerId === customerId ? "true" : undefined} onClick={() => selectCustomer(item.customerId)}>
                <strong>{item.customerName}</strong>
                <span>{photoLabels[status] ?? "Check photo status"} <span aria-hidden="true">·</span> {access.text}</span>
              </button>
            </li>;
          })}
        </ul>
        {!visible.length && <p>No matches. Check the name on the STOR24 enquiry or tenancy record.</p>}
        {!search.trim() && people.length > visible.length && <p>Showing 10 recent customers. Search for a different customer by name.</p>}
      </div>
      <div className="face-request-panel" tabIndex={-1} ref={selectedPanel} aria-label="Customer photo actions">
        <h3>{person?.customerName ?? "Select a customer"}</h3>
        <div className="field"><label htmlFor="face-request-store">Store</label><select id="face-request-store" value={facilityId} onChange={event => { setFacilityId(event.target.value); setHandoff(null); setEmailStatus(""); setError(""); }}>{facilities.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
        <div className="face-email-action">
          <button className="button button-primary" type="button" aria-describedby="face-email-hint" disabled={busy || !facilityId || virtualTest || !!storeEmailBlock || !person?.hasEmail || !photoCanBeRequested} onClick={() => void emailPhoto()}>Email photo link</button>
          <p id="face-email-hint">{emailHint}</p>
          {emailStatus && <p role="status">{emailStatus}</p>}
        </div>
    {person ? <div className="hikcentral-link-preview"><p>{person.personId ? <>HikCentral person ID <strong>{person.personId}</strong></> : "No HikCentral record linked yet"}</p><p>Photo status: <strong>{person.photo?.status.replaceAll("_", " ").toLowerCase() ?? "not captured"}</strong>. {person.photo?.status === "PROVIDER_ACCEPTED" ? "HikCentral accepted the person and face. Reader distribution and door permission need separate checks." : null}{person.photo?.status === "PROVIDER_UNCERTAIN" ? "The provider result is uncertain. Ask the integration manager to check HikCentral before any new upload." : null}</p>
      {linkNeedsReview ? <p role="alert">This customer&apos;s provider identity needs manager review before a photo visit.</p> : null}
      {canSend && person.personId && person.photo?.status === "PROVIDER_ACCEPTED" ? <div><p>If this person was deleted directly in HikCentral, check and reconcile the old link before another capture. This does not grant doors.</p><button className="button button-secondary" type="button" disabled={busy} onClick={() => void checkDeletedPerson()}>{busy ? "Checking…" : "Check deleted HikCentral person"}</button></div> : null}
      {!linkNeedsReview && (!person.photo || ["EXPIRED", "REJECTED", "WITHDRAWN", "PROVIDER_ACCEPTED", "PROVIDER_REMOVED"].includes(person.photo.status)) ? <><p>{person.photo?.status === "PROVIDER_ACCEPTED" ? "Recapture replaces this customer's current HikCentral face after a fresh consent, staff review and provider readback. Existing door permissions are tracked separately." : "For a customer at the counter, confirm their ID and prepare a tablet QR."}</p>{canSyntheticTest && person.photo?.status !== "PROVIDER_ACCEPTED" ? <label><input type="checkbox" checked={virtualTest} onChange={event => { setVirtualTest(event.target.checked); setIdentityChecked(false); }} /> Virtual-person live access test</label> : null}{virtualTest ? <><label>Test reason<input type="text" value={testReason} maxLength={200} onChange={event => setTestReason(event.target.value)} placeholder="Describe this controlled test" /></label><label><input type="checkbox" checked={testAcknowledged} onChange={event => setTestAcknowledged(event.target.checked)} /> I am authorised to test live door permissions for this fictional record, and site security is informed. STOR24 will assign Block24 and Midpoint automatically after HikCentral accepts the photo.</label></> : <label><input type="checkbox" checked={identityChecked} onChange={event => setIdentityChecked(event.target.checked)} /> I checked this customer&apos;s original identity document against the STOR24 record in person.</label>}<div><button className="button button-secondary" type="button" disabled={busy || !facilityId || (virtualTest ? !testAcknowledged || testReason.trim().length < 8 : !identityChecked)} onClick={() => void prepare()}>{busy ? "Preparing…" : virtualTest ? "Prepare virtual test photo and QR" : person.photo?.status === "PROVIDER_ACCEPTED" ? "Recapture / replace face" : "Prepare customer photo screen and QR"}</button></div></> : null}
      {handoff ? <div className="face-handoff" aria-live="polite"><div><h3>QR ready for the tablet</h3><ol><li>Open the tablet camera and point it at this QR.</li><li>Tap the link that appears. The customer reads the notice, agrees and takes their own photo.</li><li>When the tablet says “Your photo was saved”, take it back and check the photo here.</li></ol><p>This QR works once and expires at {new Date(handoff.expiresAt).toLocaleTimeString("en-ZA", { timeZone: "Africa/Johannesburg", hour: "2-digit", minute: "2-digit" })}.</p><button className="button button-secondary" type="button" onClick={() => window.location.reload()}>Check saved photo</button></div><Image src={handoff.qr} alt="Scan to open the customer-only HikCentral photo screen" width={240} height={240} unoptimized /></div> : null}
      {person.photo?.status === "WAITING_REVIEW" ? <div className="face-review-block"><h3>Review and send</h3><p>Open the exact submitted image. {person.photo.syntheticTest ? "For this virtual test, STOR24 assigns both access levels automatically after provider acceptance." : "HikCentral will create or update the person and face; approved door rights are checked separately."}</p><button className="button button-secondary" type="button" disabled={busy} onClick={() => void openPhoto()}>Open photo for private review</button>{preview ? <div><Image src={preview} alt={`Private facial photo submitted by ${person.customerName}`} width={320} height={320} unoptimized style={{ maxWidth: "100%", height: "auto", objectFit: "contain" }} /><label><input type="checkbox" checked={reviewConfirmed} onChange={event => setReviewConfirmed(event.target.checked)} /> {person.photo.syntheticTest ? "I reviewed this fictional image and confirm it is for the authorised virtual test." : person.photo.emailPhoto ? "I checked the customer’s original ID in person and matched it to this emailed photo." : "This image matches the original ID and is suitable for HikCentral."}</label>{canSend && !person.photo.syntheticTest && !accessState?.approvalExpiresAt && accessState?.blockers.includes("No active handed-over tenancy or current manager-approved visit") ? <div><p>For a customer without a tenancy, an integration manager can approve a supervised two-hour visit before sending the photo. Approval expires after two hours; face access is removed after the site is confirmed empty overnight.</p><button className="button button-secondary" type="button" disabled={busy || !reviewConfirmed} onClick={() => void checkAccess("approve-visit")}>Approve supervised visit (2 hours)</button></div> : null}<div className="button-row"><button className="button button-secondary" type="button" disabled={busy} onClick={() => void decide("REJECT")}>Reject and erase</button>{canSendPhoto ? <button className="button button-primary" type="button" disabled={busy || !reviewConfirmed} onClick={() => void decide("SEND")}>{busy ? "Sending…" : person.photo.syntheticTest ? "Send face and automatically assign 12 + 7" : person.personId ? "Update HikCentral face" : "Create HikCentral person with photo"}</button> : <p>Ask someone with permission to send reviewed photos for this store.</p>}</div></div> : null}</div> : null}
      <div className="face-review-block" aria-live="polite"><h3>Face reader access</h3><p>HikCentral person and photo are separate from door rights. An active handed-over tenancy or supervised manager-approved visit and the exact Block24 and Midpoint non-tenant group mapping are required.</p>{accessState ? <><p><strong>{accessState.grants.some(item => item.status === "REVIEW_REQUIRED") ? "Needs manager review" : accessState.grants.some(item => item.status === "LOCKED") ? "Face entry locked · Block24 entry closed" : accessState.accessLocked && accessState.grants.some(item => item.status === "GRANTED") ? "Overnight lock pending site clearance" : accessState.grants.some(item => item.status === "EXTERNAL") ? "Manual access must be reconciled" : accessState.grants.length === 2 && accessState.grants.every(item => item.status === "GRANTED") ? "Both access levels assigned in HikCentral" : "Door access not confirmed"}</strong></p>{accessState.approvalExpiresAt ? <p>{accessState.syntheticTestActive ? "Synthetic test grant stays active until staff end it." : "Supervised visit approved until " + new Date(accessState.approvalExpiresAt).toLocaleTimeString("en-ZA", { timeZone: "Africa/Johannesburg" }) + "."} {canSend ? <button className="button button-secondary" type="button" disabled={busy} onClick={() => void checkAccess("revoke-visit")}>Revoke visit access</button> : null}</p> : null}{accessState.blockers.length ? <ul>{accessState.blockers.map(item => <li key={item}>{item}</li>)}</ul> : null}{accessState.grants.length ? <table className="face-customer-table"><thead><tr><th>Access level ID</th><th>State</th></tr></thead><tbody>{accessState.grants.map(item => <tr key={item.accessLevelId}><td>{item.accessLevelId}</td><td>{item.status.replaceAll("_", " ").toLowerCase()}</td></tr>)}</tbody></table> : null}</> : <p>Checking access state…</p>}{canSend ? <>{person.photo?.status === "PROVIDER_ACCEPTED" && accessState?.blockers.includes("No active handed-over tenancy or current manager-approved visit") ? <div><label><input type="checkbox" checked={reviewConfirmed} onChange={event => setReviewConfirmed(event.target.checked)} /> I reviewed this exact photo against the person&apos;s original ID before sending it to HikCentral.</label><button className="button button-primary" type="button" disabled={busy || !reviewConfirmed} onClick={() => void checkAccess("approve-visit")}>Approve supervised visit and assign doors (2 hours)</button></div> : null}<button className="button button-secondary" type="button" disabled={busy} onClick={() => void checkAccess()}>{busy ? "Checking…" : "Check and reconcile access"}</button>{accessState?.eligible && accessState.restorationReady && accessState.grants.length === 2 && accessState.grants.every(item => item.status === "LOCKED") ? <button className="button button-primary" type="button" disabled={busy} onClick={() => void checkAccess("restore")}>Restore now after payment check</button> : null}</> : null}<p>Membership confirmation is an API readback. Reader distribution and physical entry still need a site test.</p></div>
      {canSend ? <div className="face-review-block"><h3>Manager access control</h3><p>A manager lock schedules removal of STOR24-managed face entry at Block24 and Midpoint after the nightly empty-site check. The person and face remain in HikCentral; Midpoint entry and exit use the guest process; Block24 entry stays closed until access is restored. A verified payment clears a financial lock automatically; a manager lock stays until unlocked here. Use the Midpoint guest exit for the current visit, then scan at the next entry.</p><label>Reason for change<input type="text" value={lockReason} maxLength={200} onChange={event => setLockReason(event.target.value)} placeholder="Enter the reason (8–200 characters)" /></label><button className="button button-secondary" type="button" disabled={busy || lockReason.trim().length < 8} onClick={() => void checkAccess(accessState?.manuallyLocked ? "manager-unlock" : "manager-lock")}>{accessState?.manuallyLocked ? "Remove manager lock" : "Schedule face entry lock"}</button></div> : null}
      {canSyntheticTest && person.personId && person.photo?.status === "PROVIDER_ACCEPTED" && accessState?.blockers.includes("No active handed-over tenancy or current manager-approved visit") && !accessState.approvalExpiresAt ? <div className="face-review-block"><h3>Provider assignment test</h3><p>For a fictional record, this grants live Block24 and Midpoint door permissions to its HikCentral person for an API readback test. It does not prove face recognition. The grant stays active until an authorised manager ends it; removal waits for a confirmed empty site. Do not present a screen photo to a reader.</p><label>Test reason<input type="text" value={testReason} maxLength={200} onChange={event => setTestReason(event.target.value)} placeholder="Describe this controlled API test" /></label><label><input type="checkbox" checked={testAcknowledged} onChange={event => setTestAcknowledged(event.target.checked)} /> I understand this assigns live doors to an unverified photo and have informed site security.</label><button className="button button-primary" type="button" disabled={busy || !testAcknowledged || testReason.trim().length < 8} onClick={() => void checkAccess("approve-test-visit")}>Assign both access levels for test</button></div> : null}
        </div> : null}
        {error ? <p className="form-error" role="alert">{error}</p> : null}
      </div>
    </div>
  </section>;
}
