"use client";

import { InitialRentFields } from "./initial-rent-fields";
import { MoveInProgressNav } from "./move-in-progress-nav";
import type { MoveInProgress } from "@/lib/move-in-progress";
import { useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Plus, Search, X, Warehouse, FileCheck2, Wallet, ShieldCheck, Camera, KeyRound } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatusPill } from "@/components/status-pill";
import { southAfricaDateKey } from "@/lib/south-africa-time";
import type { ReservationMoveInReadiness } from "@/lib/reservation-move-in";
import { ReservationMoveInConfirmation } from "@/components/reservation-move-in-confirmation";

type Unit = {
  id: string;
  facilityId: string;
  number: string;
  floor: string;
  zone: string;
  status: string;
  monthlyRate: number;
  typeName: string;
  width: number | null;
  length: number | null;
  area: number | null;
  features: string[];
};
type Facility = { id: string; name: string };
type Customer = { id: string; name: string; email: string | null };
type Reservation = {
  leadId?: string | null;
  canRecordPayment?: boolean;
  canCancel?: boolean;
  canReviewPhoto?: boolean;
  progress?: MoveInProgress;
  canReviewIdentity?: boolean;
  id: string;
  facilityId: string;
  customerId: string;
  unitId: string;
  label: string;
  paymentMethod: string | null;
  intendedMoveIn: string | null;
  quotedRate: number;
  legacyHandover?: boolean;
  legacyAccountId?: string | null;
  readiness: ReservationMoveInReadiness | null;
};

export function MoveInWorkspace({
  facilities,
  units,
  customers,
  reservations,
  initialReservationId,
  signedHandoverLinks,
  trainingEntry,
  action,
}: {
  facilities: Facility[];
  units: Unit[];
  customers: Customer[];
  reservations: Reservation[];
  initialReservationId?: string;
  signedHandoverLinks?: Record<string, string>;
  trainingEntry?: ReactNode;
  action: (data: FormData) => void | Promise<void>;
}) {
  const initialReservation = reservations.find(
    (item) => item.id === initialReservationId && units.some(unit => unit.id === item.unitId),
  );
  const [facilityId, setFacilityId] = useState(
    initialReservation?.facilityId ?? facilities[0]?.id ?? "",
  );
  const [selectedId, setSelectedId] = useState(
    initialReservation?.unitId ?? "",
  );
  const [filterMode, setFilterMode] = useState<"size" | "area">("size");
  const [filterKey, setFilterKey] = useState("ALL");
  const [floorFilter, setFloorFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [find, setFind] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [step, setStep] = useState<1 | 2>(initialReservation ? 2 : 1);
  const [customerOptions, setCustomerOptions] = useState(customers);
  const [customerId, setCustomerId] = useState(
    initialReservation?.customerId ?? "",
  );
  const [reservationId, setReservationId] = useState(initialReservation?.id ?? "");
  const selectedReservation = reservations.find(item => item.id === reservationId && item.unitId === selectedId);
  function selectReservation(id: string) {
    setReservationId(id);
    const reservation = reservations.find(item => item.id === id);
    if (reservation) setCustomerId(reservation.customerId);
  }
  function selectUnit(id: string) {
    setSelectedId(id);
    const matches = reservations.filter(item => item.unitId === id);
    selectReservation(matches.length === 1 ? matches[0].id : "");
  }
  const [showCustomer, setShowCustomer] = useState(false);
  const [customerBusy, setCustomerBusy] = useState(false);
  const [customerError, setCustomerError] = useState("");
  const available = useMemo(
    () =>
      units.filter(
        (unit) =>
          unit.facilityId === facilityId &&
          ["AVAILABLE", "RESERVED"].includes(unit.status),
      ),
    [units, facilityId],
  );
  const floors = useMemo(
    () =>
      [...new Set(available.map((unit) => unit.floor).filter(Boolean))].sort(
        (a, b) =>
          a.localeCompare(b, "en-ZA", { numeric: true, sensitivity: "base" }),
      ),
    [available],
  );
  const activeFilterCount = [
    filterKey !== "ALL",
    floorFilter !== "ALL",
    statusFilter !== "ALL",
    Boolean(find),
  ].filter(Boolean).length;
  function clearFilters() {
    setFilterKey("ALL"); setPage(1);
    setFloorFilter("ALL");
    setStatusFilter("ALL");
    setFind("");
  }
  const groups = useMemo(() => {
    const counts = new Map<
      string,
      { type: string; measure: string; count: number }
    >();
    available.forEach((unit) => {
      const measure =
        filterMode === "area"
          ? (unit.area?.toFixed(1) ?? "Not set")
          : unit.width && unit.length
            ? `${unit.width.toFixed(1)} × ${unit.length.toFixed(1)} m`
            : "Not set";
      const key = `${unit.typeName}|${measure}`;
      const current = counts.get(key);
      counts.set(key, {
        type: unit.typeName,
        measure,
        count: (current?.count ?? 0) + 1,
      });
    });
    return [...counts.entries()].map(([key, value]) => ({ key, ...value }));
  }, [available, filterMode]);
  const visible = available.filter((unit) => {
    const measure =
      filterMode === "area"
        ? (unit.area?.toFixed(1) ?? "Not set")
        : unit.width && unit.length
          ? `${unit.width.toFixed(1)} × ${unit.length.toFixed(1)} m`
          : "Not set";
    return (
      (filterKey === "ALL" || filterKey === `${unit.typeName}|${measure}`) &&
      (floorFilter === "ALL" || unit.floor === floorFilter) &&
      (statusFilter === "ALL" || unit.status === statusFilter) &&
      (!find || unit.number.toLowerCase().includes(find.toLowerCase()))
    );
  });
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageUnits = visible.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const selected = units.find((unit) => unit.id === selectedId);
  const signedHandoverHref = signedHandoverLinks?.[selectedId];
  const agreementSigned = Boolean(signedHandoverHref || selectedReservation?.readiness?.signed);

  function continueMoveIn() {
    if (signedHandoverHref) window.location.assign(signedHandoverHref);
    else setStep(2);
  }
  const selectedCustomer = customerOptions.find(
    (customer) => customer.id === customerId,
  );
  const canSendForSignature =
    Boolean(customerId) &&
    Boolean(units.find(unit => unit.id === selectedId)) &&
    Boolean(selectedCustomer?.email);

  async function addCustomer(formData: FormData) {
    const text = (key: string) => String(formData.get(key) ?? "").trim();
    setCustomerBusy(true);
    setCustomerError("");
    const response = await fetch("/api/v1/leasing/customers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: text("type"),
        firstName: text("firstName") || undefined,
        lastName: text("lastName") || undefined,
        companyName: text("companyName") || undefined,
        phone: text("phone") || undefined,
        email: text("email") || undefined,
        identityRef: text("identityRef") || undefined,
        billingAddress: {
          city: text("city"),
          province: text("province"),
          country: "South Africa",
        },
        communicationConsent: {
          email: formData.get("emailConsent") === "on",
          sms: formData.get("smsConsent") === "on",
          whatsapp: formData.get("whatsappConsent") === "on",
          phone: false,
          recordedAt: new Date().toISOString(),
          source: "STAFF_RECORDED",
        },
      }),
    });
    const payload = await response.json();
    setCustomerBusy(false);
    if (!response.ok) {
      setCustomerError(
        payload.error?.message ?? "Customer could not be created.",
      );
      return;
    }
    const name =
      payload.data.companyName ||
      [payload.data.firstName, payload.data.lastName].filter(Boolean).join(" ");
    setCustomerOptions((current) => [
      { id: payload.data.id, name, email: payload.data.email ?? null },
      ...current,
    ]);
    setCustomerId(payload.data.id);
    setShowCustomer(false);
  }

  return (
    <div className="page-stack move-in-workspace" data-guide="move-in-workspace">
      <PageHeader
        eyebrow="Operations centre · Accounts"
        title="Move in"
        description={
          step === 1
            ? "Select an available unit using size or floor-area availability."
            : selectedReservation?.legacyHandover
              ? "Review the existing lease and account before continuing."
              : selectedReservation?.readiness
              ? "Review the existing signed agreement, payment and move-in date before recording key handover."
              : "Complete the booking details, then review and sign the agreement with the customer now."
        }
        action={selectedReservation?.leadId
          ? <a className="button button-secondary" href={`/leads?lead=${encodeURIComponent(selectedReservation.leadId)}`}><ArrowLeft size={16} aria-hidden="true" /> Back to enquiry</a>
          : step === 1 ? <a className="button button-secondary" href="/operations/move-in/multiple">Move in multiple units</a> : undefined}
      />
      {trainingEntry}
      {(step === 1 || (!selectedReservation?.readiness && !selectedReservation?.legacyHandover)) && <MoveInProgressNav steps={[
        { label: "Select unit", icon: Warehouse, status: selectedId ? `Unit ${selected?.number}` : "Choose a unit", complete: Boolean(selectedId), onClick: () => setStep(1) },
        { label: "Agreement", icon: FileCheck2, status: agreementSigned ? "Signed" : "Not signed", complete: agreementSigned, onClick: selectedId ? continueMoveIn : undefined },
        { label: "Payment", icon: Wallet, status: selectedReservation?.readiness?.paymentVerified ? "Verified" : "Awaiting payment", complete: Boolean(selectedReservation?.readiness?.paymentVerified), onClick: selectedReservation?.readiness ? () => setStep(2) : undefined },
        { label: "Check ID", icon: ShieldCheck, status: selectedReservation?.progress?.identityAccepted ? "Accepted" : "Check required", complete: Boolean(selectedReservation?.progress?.identityAccepted), onClick: selectedReservation?.readiness ? () => setStep(2) : undefined },
        { label: "Access photo", icon: Camera, status: selectedReservation?.progress?.photoReviewed ? "Reviewed" : "Capture / review", complete: Boolean(selectedReservation?.progress?.photoReviewed), onClick: selectedReservation?.readiness ? () => setStep(2) : undefined },
        { label: "Hand over keys", icon: KeyRound, status: selectedReservation?.progress?.handedOver ? "Recorded" : "Not recorded", complete: Boolean(selectedReservation?.progress?.handedOver), onClick: selectedReservation?.readiness ? () => setStep(2) : undefined },
      ]} />}
      {step === 1 ? (
        <section className="unit-selector-layout">
          <article className="panel unit-results">
            <div className="unit-toolbar">
              <label>
                Store
                <select
                  value={facilityId}
                  onChange={(event) => {
                    setFacilityId(event.target.value);
                    selectUnit("");
                    setFilterKey("ALL"); setPage(1);
                    setFloorFilter("ALL");
                  }}
                >
                  {facilities.map((facility) => (
                    <option key={facility.id} value={facility.id}>
                      {facility.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Floor
                <select
                  value={floorFilter}
                  onChange={(event) => { setFloorFilter(event.target.value); setPage(1); }}
                >
                  <option value="ALL">All floors</option>
                  {floors.map((floor) => (
                    <option key={floor} value={floor}>
                      {floor}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Status
                <select
                  value={statusFilter}
                  onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}
                >
                  <option value="ALL">All statuses</option>
                  <option value="AVAILABLE">Vacant</option>
                  <option value="RESERVED">Reserved</option>
                </select>
              </label>
              <label className="unit-find">
                <Search size={16} />
                <input
                  value={find}
                  aria-label="Find unit number"
                  onChange={(event) => { setFind(event.target.value); setPage(1); }}
                  placeholder="Find unit number"
                />
              </label>
              {activeFilterCount > 0 ? (
                <button
                  type="button"
                  className="text-button"
                  onClick={clearFilters}
                >
                  <X size={14} />
                  Clear filters ({activeFilterCount})
                </button>
              ) : null}
              <strong>{visible.length} units</strong>
            </div>
            <div className="table-wrap">
              <table className="data-table unit-table">
                <thead>
                  <tr>
                    <th>Unit</th>
                    <th>Type</th>
                    <th>Size</th>
                    <th>Area</th>
                    <th>Rent</th>
                    <th>Floor</th>
                    <th>Features</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {pageUnits.map((unit) => (
                    <tr
                      key={unit.id}
                      className={selectedId === unit.id ? "selected" : ""}
                      onClick={() => selectUnit(unit.id)}
                    >
                      <td>
                        <input
                          aria-label={`Select unit ${unit.number}`}
                          type="radio"
                          checked={selectedId === unit.id}
                          onChange={() => selectUnit(unit.id)}
                        />{" "}
                        <strong>{unit.number}</strong>
                      </td>
                      <td>{unit.typeName}</td>
                      <td>
                        {unit.width && unit.length
                          ? `${unit.width.toFixed(1)} × ${unit.length.toFixed(1)} m`
                          : "—"}
                      </td>
                      <td>{unit.area?.toFixed(1) ?? "—"} m²</td>
                      <td>
                        R{" "}
                        {unit.monthlyRate.toLocaleString("en-ZA", {
                          minimumFractionDigits: 2,
                        })}
                      </td>
                      <td>{unit.floor || "—"}</td>
                      <td>{unit.features.join(", ") || unit.zone || "—"}</td>
                      <td>
                        <StatusPill
                          tone={
                            unit.status === "AVAILABLE" ? "positive" : "warning"
                          }
                        >
                          {unit.status === "AVAILABLE" ? "Vacant" : "Reserved"}
                        </StatusPill>
                      </td>
                    </tr>
                  ))}
                {!visible.length && <tr><td colSpan={8}><div className="empty-state"><strong>No units match these filters</strong><p>Try another floor, size or unit number.</p><button className="text-button" type="button" onClick={clearFilters}>Clear filters</button></div></td></tr>}
                </tbody>
              </table>
            </div>
            <nav className="unit-pagination" aria-label="Unit result pages">
              <span>{visible.length ? `${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, visible.length)}` : "0"} of {visible.length} units</span>
              <div><button type="button" className="button button-secondary" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Previous page</button><span>{currentPage} / {pageCount}</span><button type="button" className="button button-secondary" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>Next page</button></div>
            </nav>
          </article>
          <aside className="unit-filter-panel">
            <section className="panel">
              <h3>Selected unit</h3>
              <strong className="selected-unit-number">
                {selected?.number ?? "None"}
              </strong>
            </section>
            <section className="panel unit-size-filters">
              <h3>Find your fit</h3>
              <div className="filter-toggle">
                <label>
                  <input
                    type="radio"
                    checked={filterMode === "size"}
                    onChange={() => {
                      setFilterMode("size");
                      setFilterKey("ALL"); setPage(1);
                    }}
                  />
                  Size
                </label>
                <label>
                  <input
                    type="radio"
                    checked={filterMode === "area"}
                    onChange={() => {
                      setFilterMode("area");
                      setFilterKey("ALL"); setPage(1);
                    }}
                  />
                  Area
                </label>
              </div>
              <button
                type="button"
                className={
                  filterKey === "ALL" ? "filter-row active" : "filter-row"
                }
                onClick={() => { setFilterKey("ALL"); setPage(1); }}
              >
                <span>All eligible units</span>
                <strong>{available.length}</strong>
              </button>
              {groups.map((group) => (
                <button
                  type="button"
                  className={
                    filterKey === group.key ? "filter-row active" : "filter-row"
                  }
                  onClick={() => { setFilterKey(group.key); setPage(1); }}
                  key={group.key}
                >
                  <span>
                    {group.type}
                    <small>{group.measure}</small>
                  </span>
                  <strong>{group.count}</strong>
                </button>
              ))}
            </section>
            <section className="panel">
              <h3>Note</h3>
              <p>
                {selected
                  ? `${selected.typeName}, ${selected.area?.toFixed(1) ?? "area not set"} m² at R ${selected.monthlyRate.toLocaleString("en-ZA")} per month.`
                  : "Select a unit to continue."}
              </p>
            </section>
          </aside>
        </section>
      ) : selectedReservation?.legacyHandover ? (
        <section className="panel panel-spacious"><h2>Continue the existing lease</h2><p>This booking already has a lease. Use the existing record rather than creating another agreement.</p>{selectedReservation.legacyAccountId ? <a className="button button-primary" href={`/operations/accounts?accountId=${encodeURIComponent(selectedReservation.legacyAccountId)}`}>Open pending lease and account</a> : <p>The linked lease needs staff review.</p>}</section>
      ) : selectedReservation?.readiness ? (
        <ReservationMoveInConfirmation key={selectedReservation.id} reservationId={selectedReservation.id}
          customerName={selectedCustomer?.name ?? selectedReservation.label} unitNumber={selected?.number ?? ""}
          progress={selectedReservation.progress} canReviewPhoto={selectedReservation.canReviewPhoto} canReviewIdentity={selectedReservation.canReviewIdentity} canRecordPayment={selectedReservation.canRecordPayment} canCancel={selectedReservation.canCancel} readiness={selectedReservation.readiness} onBack={() => setStep(1)} />
      ) : (
        <section className="panel panel-spacious">
          <form key={`${selectedId}:${reservationId}`} action={action} className="move-in-form">
            <input
              type="hidden"
              name="facilityId"
              value={selected?.facilityId ?? facilityId}
            />
            <input type="hidden" name="unitId" value={selectedId} />
            <label>
              Selected unit
              <input
                value={
                  selected
                    ? `${selected.number} · ${selected.typeName} · R ${selected.monthlyRate.toLocaleString("en-ZA")}`
                    : ""
                }
                readOnly
              />
            </label>
            <label>
              Customer
              <select
                name="customerId"
                required
                value={customerId}
                onChange={(event) => setCustomerId(event.target.value)}
                disabled={Boolean(selectedReservation)}
              >
                <option value="">Select customer</option>
                {customerOptions.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.name}
                  </option>
                ))}
              </select>
              {selectedReservation && <input type="hidden" name="customerId" value={customerId} />}
              <button
                type="button"
                className="text-button move-in-add-customer"
                onClick={() => {
                  setShowCustomer(true);
                  setCustomerError("");
                }}
              >
                <Plus size={14} />
                Add a new customer
              </button>
            </label>
            <label>
              Reservation
              <select
                name="reservationId"
                value={reservationId}
                onChange={event => selectReservation(event.target.value)}
                required={selected?.status === "RESERVED"}
              >
                <option value="">{selected?.status === "RESERVED" ? "Select the existing booking" : "Direct move-in"}</option>
                {reservations
                  .filter((item) => item.unitId === selectedId)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
              </select>
            </label>
            <InitialRentFields key={selectedId+reservationId} rate={selectedReservation?.quotedRate ?? selected?.monthlyRate ?? 0} date={selectedReservation?.intendedMoveIn ?? southAfricaDateKey(new Date())}/>
            <label>
              Payment method
              <select
                name="paymentMethod"
                defaultValue={
                  selectedReservation?.paymentMethod === "UNDECIDED"
                    ? ""
                    : (selectedReservation?.paymentMethod ?? "")
                }
                required
              >
                <option value="">Select and confirm payment method</option>
                <option value="DEBIT_ORDER">Debit order</option>
                <option value="CARD">Credit / debit card</option>
                <option value="EFT">EFT</option>
                <option value="OTHER">Other</option>
              </select>
              <small>
                {selectedReservation?.paymentMethod === "UNDECIDED"
                  ? "The customer had not decided offline. Confirm this before sending."
                  : "Prefilled from the reservation. Confirm it before BlendSign selects the matching lease."}
              </small>
            </label>
            <section className="lease-sign-panel">
              <h3>Lease agreement</h3>
              <p className="lease-summary" style={{ fontStyle: "italic" }}>
                Review the agreement and complete customer signing during this visit or call.
                The customer provides their own acceptance, initials and signature.
                For a walk-in, open signing on the counter device; for a phone-in,
                share the signing link and stay on the call. The completed copy is sent afterwards.
              </p>
              <small>Agreement wording remains subject to legal approval. This is separate from the customer signing status.</small>
            </section>
            <label>Signing process
              <select name="invitationDelivery" defaultValue="ASSISTED">
                <option value="ASSISTED">Review and sign now (walk-in or phone-in)</option>
                <option value="PAPER">Upload a signed paper agreement</option>
                <option value="EMAIL">Email invitation for later signing</option>
              </select>
            </label>
            {!selectedCustomer?.email && customerId ? (
              <p className="form-error">
                Add an email address to this customer before sending the lease.
              </p>
            ) : null}
            <div className="form-actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setStep(1)}
              >
                <ArrowLeft size={16} />
                Back
              </button>
              <button
                className="button button-primary"
                disabled={!canSendForSignature}
              >
                Continue to agreement signing
              </button>
            </div>
          </form>
        </section>
      )}
      {step === 1 ? (
        <div className="form-footer move-in-navigation">
          <span className="move-in-step-number" aria-hidden="true">1</span>
          <div className="move-in-selection" aria-live="polite"><small>UNIT SELECTION</small><strong>{selected ? `Unit ${selected.number} · ${selected.area?.toFixed(1) ?? "—"} m² · R ${selected.monthlyRate.toLocaleString("en-ZA")} / month` : "Choose a unit to continue"}</strong><span>{signedHandoverHref ? "This unit has a signed lease ready for handover checks." : selected ? "Your space is selected. Continue to customer details." : "Select an available space for your customer."}</span></div>
          <button
            className="button button-secondary"
            type="button"
            onClick={() => history.back()}
          >
            <ArrowLeft size={16} />
            Back
          </button>
          <button
            className="button button-primary"
            type="button"
            disabled={!selectedId}
            onClick={continueMoveIn}
          >
            {signedHandoverHref ? "Open signed lease handover" : "Next"}
            <ArrowRight size={16} />
          </button>
        </div>
      ) : null}
      {showCustomer ? (
        <div className="modal-backdrop">
          <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="move-in-customer-title">
            <button
              className="modal-close"
              aria-label="Close add customer"
              onClick={() => setShowCustomer(false)}
            >
              <X size={18} />
            </button>
            <p className="eyebrow">Move in</p>
            <h2 id="move-in-customer-title">Add customer</h2>
            <p className="modal-copy">
              Create the operational customer record without leaving the move-in
              workflow.
            </p>
            <form action={addCustomer} className="invite-form">
              <label>
                Customer type
                <select name="type" defaultValue="INDIVIDUAL">
                  <option value="INDIVIDUAL">Individual</option>
                  <option value="BUSINESS">Business</option>
                </select>
              </label>
              <label>
                First name
                <input name="firstName" />
              </label>
              <label>
                Last name
                <input name="lastName" />
              </label>
              <label>
                Company name
                <input name="companyName" />
              </label>
              <label>
                Mobile / phone
                <input name="phone" />
              </label>
              <label>
                Email
                <input name="email" type="email" />
              </label>
              <label>
                SA ID or passport
                <input name="identityRef" />
              </label>
              <label>
                City
                <input name="city" />
              </label>
              <label>
                Province
                <input name="province" />
              </label>
              <label className="check-label">
                <input name="emailConsent" type="checkbox" />
                <span>Email consent</span>
              </label>
              <label className="check-label">
                <input name="smsConsent" type="checkbox" />
                <span>SMS consent</span>
              </label>
              <label className="check-label">
                <input name="whatsappConsent" type="checkbox" />
                <span>WhatsApp consent</span>
              </label>
              {customerError ? (
                <p className="form-error">{customerError}</p>
              ) : null}
              <div className="form-actions">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setShowCustomer(false)}
                >
                  Cancel
                </button>
                <button
                  className="button button-primary"
                  disabled={customerBusy}
                >
                  {customerBusy ? "Saving…" : "Add customer"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
