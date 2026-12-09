"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import Link from "next/link";
import { CalendarCheck, CalendarPlus, ClockAlert, LogIn, Plus, Search, Tags, X, XCircle } from "lucide-react";
import { ReservationUnitPicker, type ReservationMap } from "@/components/reservation-unit-picker";
import { PageHeader } from "@/components/page-header";
import { StatusPill } from "@/components/status-pill";
import { formatSouthAfricaDateTime } from "@/lib/south-africa-time";

type Unit = {
  id: string;
  facilityId: string;
  number: string;
  monthlyRate: string;
  unitType: { name: string; areaSqMetres: string | null };
};
type Facility = { id: string; name: string; units: Unit[]; maps?: ReservationMap[] };
type Customer = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  email: string | null;
  phone: string | null;
};
type Reservation = {
  productLine?: string;
  id: string;
  status: string;
  quotedRate: string;
  holdExpiresAt: string | null;
  intendedMoveIn: string | null;
  createdAt: string;
  facility: { id: string; name: string };
  customer: Customer;
  unit: Unit;
  lead: { id: string } | null;
  convertedTenancy?: { id: string; status?: string } | null;
};
type Payload = {
  facilities: Facility[];
  customers: Customer[];
  reservations: Reservation[];
};
const customerName = (customer: Customer) =>
  customer.companyName ||
  [customer.firstName, customer.lastName].filter(Boolean).join(" ") ||
  "Unnamed customer";
const formatDate = (date: string | null) => formatSouthAfricaDateTime(date);
const money = z.string().min(1).refine(value => Number.isFinite(Number(value)));
const date = z.string().datetime({ offset: true });
const customerSchema = z.object({ id: z.string().min(1), firstName: z.string().nullable(), lastName: z.string().nullable(), companyName: z.string().nullable(), email: z.string().nullable(), phone: z.string().nullable() });
const unitSchema = z.object({ id: z.string().min(1), facilityId: z.string().min(1), number: z.string(), monthlyRate: money, unitType: z.object({ name: z.string(), areaSqMetres: money.nullable() }) });
const reservationReadSchema = z.object({ data: z.object({
  facilities: z.array(z.object({ id: z.string().min(1), name: z.string(), units: z.array(unitSchema), maps: z.array(z.object({id:z.string(),name:z.string(),width:z.number(),height:z.number(),elements:z.array(z.object({id:z.string(),type:z.string(),x:z.number(),y:z.number(),width:z.number(),height:z.number(),rotation:z.number(),label:z.string().nullable(),unitId:z.string().nullable()}))})).optional() })),
  customers: z.array(customerSchema),
  reservations: z.array(z.object({ productLine: z.string().optional(), id: z.string().min(1), status: z.enum(["ACTIVE", "CONVERTED", "CANCELLED", "EXPIRED"]), quotedRate: money, holdExpiresAt: date.nullable(), intendedMoveIn: date.nullable(), createdAt: date, facility: z.object({ id: z.string().min(1), name: z.string() }), customer: customerSchema, unit: unitSchema, lead: z.object({ id: z.string() }).nullable(), convertedTenancy: z.object({ id: z.string(), status: z.string().optional() }).nullable().optional() })),
}) });
const emptyData: Payload = { facilities: [], customers: [], reservations: [] };

export function ReservationsWorkspace({initialCustomerId="",canReviewPrices=false}: {initialCustomerId?: string;canReviewPrices?:boolean}) {
  const [data, setData] = useState<Payload>({
    facilities: [],
    customers: [],
    reservations: [],
  });
  const [facilityId, setFacilityId] = useState("");
  const [status, setStatus] = useState("ACTIVE");
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState(false);
  const [busy, setBusy] = useState(false);
  const [createBlocked, setCreateBlocked] = useState(false);
  const createRequest = useRef<AbortController | null>(null);
  const lifecycleRequest = useRef<AbortController | null>(null);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [lifecycleBlocked, setLifecycleBlocked] = useState(false);
  const uncertainLifecycle = "We could not confirm the reservation change. Review its current status before trying again. After checking, reload this page to start another change.";
  const uncertainCreate = "We could not confirm whether the reservations were created. Review the customer and all selected units before trying again. After checking, reload this page to start another save.";
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [readBusy, setReadBusy] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [readError, setReadError] = useState("");
  const [signedOut, setSignedOut] = useState(false);
  const readRequest = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    readRequest.current?.abort();
    const controller = new AbortController(); readRequest.current = controller;
    setReadBusy(true); setLoaded(false); setReadError(""); setSignedOut(false); setData(emptyData); setDialog(false);
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch("/api/v1/reservations", { cache: "no-store", signal: controller.signal });
      if (readRequest.current !== controller) return;
      if (response.status === 401 || response.status === 403) {
        setSignedOut(response.status === 401);
        setReadError(response.status === 401 ? "Your session has ended. Sign in again to view reservations." : "Reservation access is unavailable. Please contact your administrator if you require access.");
        setError(""); setNotice(""); setFacilityId(""); setQuery(""); return;
      }
      if (!response.ok) throw new Error("RESERVATIONS_READ_FAILED");
      const payload = reservationReadSchema.parse(await response.json());
      if (readRequest.current !== controller) return;
      if (controller.signal.aborted) throw new Error("RESERVATIONS_READ_TIMEOUT");
      setData(payload.data); setLoaded(true);
      setFacilityId(current => payload.data.facilities.some(f => f.id === current) ? current : payload.data.facilities[0]?.id ?? "");
    } catch {
      if (readRequest.current === controller) setReadError("Reservations could not be loaded. Refresh to try again.");
    } finally {
      clearTimeout(timer);
      if (readRequest.current === controller) { readRequest.current = null; setReadBusy(false); }
    }
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => { clearTimeout(timer); readRequest.current?.abort(); readRequest.current = null; };
  }, [load]);
  const [now] = useState(() => Date.now());
  const expiring = data.reservations.filter(
    (item) =>
      item.status === "ACTIVE" &&
      item.holdExpiresAt &&
      new Date(item.holdExpiresAt).getTime() <= now + 3 * 86400000,
  ).length;
  const visible = useMemo(
    () =>
      data.reservations.filter(
        (item) =>
          (!facilityId || item.facility.id === facilityId) &&
          (!status || item.status === status) &&
          (!query ||
            `${customerName(item.customer)} ${item.unit.number} ${item.unit.unitType.name}`
              .toLowerCase()
              .includes(query.toLowerCase())),
      ),
    [data.reservations, facilityId, status, query],
  );
  async function create(form: FormData) {
    if (createRequest.current || lifecycleRequest.current || lifecycleBlocked || createBlocked || !loaded || readBusy) return;
    const selectedUnits = form.getAll("unitId").map(String);
    if (!selectedUnits.length) { setError("Select at least one available unit."); return; }
    const input = {
      facilityId: String(form.get("facilityId") ?? ""), customerId: String(form.get("customerId") ?? ""), unitId: selectedUnits[0], quotedRate: String(form.get(`quotedRate:${selectedUnits[0]}`) ?? ""),
      holdExpiresAt: String(form.get("holdExpiresAt") ?? "") || undefined, intendedMoveIn: String(form.get("intendedMoveIn") ?? "") || undefined,
    };
    const controller = new AbortController(); createRequest.current = controller;
    const timer = setTimeout(() => controller.abort(), 20_000);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const batch = selectedUnits.length > 1;
      const body = batch ? { facilityId: input.facilityId, customerId: input.customerId, holdExpiresAt: input.holdExpiresAt, intendedMoveIn: input.intendedMoveIn, units: selectedUnits.map(unitId => ({ unitId, quotedRate: Number(form.get(`quotedRate:${unitId}`)) })) } : input;
      const response = await fetch(batch ? "/api/v1/reservations/batch" : "/api/v1/reservations", { method: "POST", signal: controller.signal, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (response.status === 401 || response.status === 403) {
        setDialog(false); setData(emptyData); setLoaded(false); setFacilityId(""); setQuery(""); setSignedOut(response.status === 401);
        setReadError(response.status === 401 ? "Your session has ended. Sign in again to create reservations." : "Reservation access is unavailable. Please contact your administrator if you require access."); return;
      }
      if ([400, 404, 409, 422].includes(response.status)) {
        const failure = await response.json().catch(() => null);
        if (failure?.error?.code === "SIGNED_RESERVATION_REQUIRES_HANDOVER") {
          setError("Open the signed reservation in Move in to cancel it before key handover, or refresh its current status."); return;
        }
        setError(response.status === 409 ? "One or more units are no longer available. Refresh and choose again." : "Check the reservation details and try again."); return;
      }
      if (!response.ok) throw new Error("RESERVATION_SAVE_UNCERTAIN");
      const row = z.object({ id: z.string().min(1), status: z.literal("ACTIVE"), facilityId: z.literal(input.facilityId), customerId: z.literal(input.customerId), unitId: z.string().min(1), quotedRate: money, holdExpiresAt: input.holdExpiresAt ? z.literal(new Date(input.holdExpiresAt).toISOString()) : z.null(), intendedMoveIn: input.intendedMoveIn ? z.literal(new Date(input.intendedMoveIn).toISOString()) : z.null() });
      const payload = await response.json();
      const confirmed = batch ? z.array(row).length(selectedUnits.length).parse(payload.data) : [row.parse(payload.data)];
      if (new Set(confirmed.map(item => item.unitId)).size !== selectedUnits.length || confirmed.some(item => !selectedUnits.includes(item.unitId) || Number(item.quotedRate) !== Number(form.get(`quotedRate:${item.unitId}`)))) throw new Error("RESERVATION_CONFIRMATION_MISMATCH");
      if (controller.signal.aborted) throw new Error("RESERVATION_SAVE_TIMEOUT");
      setDialog(false); setNotice(`${selectedUnits.length} reservation${selectedUnits.length === 1 ? "" : "s"} created and the selected unit${selectedUnits.length === 1 ? " is" : "s are"} now held.`);
      await load();
    } catch {
      setCreateBlocked(true); setError(uncertainCreate);
    } finally {
      clearTimeout(timer); createRequest.current = null; setBusy(false);
    }
  }
  async function changeReservation(item: Reservation, action: "CANCEL" | "EXTEND" | "EXPIRE", details: { holdExpiresAt?: string; reason?: string } = {}) {
    if (lifecycleRequest.current || createRequest.current || lifecycleBlocked || readBusy || !loaded) return;
    const controller = new AbortController(); lifecycleRequest.current = controller;
    setLifecycleBusy(true); setError(""); setNotice("");
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(action === "CANCEL" ? `/api/v1/reservations?id=${encodeURIComponent(item.id)}` : "/api/v1/reservations", {
        method: action === "CANCEL" ? "DELETE" : "PATCH", signal: controller.signal,
        ...(action === "CANCEL" ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify({ action, reservationId: item.id, ...details }) }),
      });
      if (response.status === 401 || response.status === 403) {
        setData(emptyData); setLoaded(false); setDialog(false); setFacilityId(""); setQuery(""); setSignedOut(response.status === 401);
        setReadError(response.status === 401 ? "Your session has ended. Sign in again to manage reservations." : "Reservation access is unavailable. Please contact your administrator if you require access."); return;
      }
      if ([400, 404, 409, 422].includes(response.status)) {
        setError(response.status === 409 ? action === "EXTEND" ? "Choose a future date later than the current hold expiry." : action === "EXPIRE" ? "Only an active overdue reservation can be expired." : "This reservation could not be cancelled. Refresh its current status before trying again." : "Check the reservation details and try again."); return;
      }
      if (!response.ok) throw new Error("RESERVATION_CHANGE_UNCERTAIN");
      const common = z.object({ id: z.literal(item.id), facilityId: z.literal(item.facility.id), unitId: z.literal(item.unit.id) });
      const schema = action === "EXTEND" ? common.extend({ status: z.literal("ACTIVE"), holdExpiresAt: z.literal(new Date(details.holdExpiresAt!).toISOString()) }) : common.extend({ status: z.literal(action === "CANCEL" ? "CANCELLED" : "EXPIRED"), unitReleased: z.boolean() });
      const result = schema.parse((await response.json()).data);
      if (controller.signal.aborted) throw new Error("RESERVATION_CHANGE_TIMEOUT");
      const verb = action === "CANCEL" ? "cancelled" : "expired";
      setNotice("holdExpiresAt" in result ? `Reservation for unit ${item.unit.number} extended to ${formatDate(result.holdExpiresAt)}.` : result.unitReleased ? `Reservation ${verb}. Unit ${item.unit.number} is available again.` : `Reservation ${verb}, but unit ${item.unit.number} remains protected by another active reservation or occupancy. Review it under Units & rates.`);
      await load();
    } catch {
      setLifecycleBlocked(true); setError(uncertainLifecycle);
    } finally {
      clearTimeout(timer); lifecycleRequest.current = null; setLifecycleBusy(false);
    }
  }
  async function cancel(item: Reservation) {
    if (lifecycleRequest.current || lifecycleBlocked) return;
    if (
      !confirm(
        `Cancel the reservation for unit ${item.unit.number} and release the unit?`,
      )
    )
      return;
    await changeReservation(item, "CANCEL");
  }
  async function extend(item: Reservation) {
    if (lifecycleRequest.current || lifecycleBlocked) return;
    const current = item.holdExpiresAt ? item.holdExpiresAt.slice(0, 10) : "";
    const date = prompt(
      "Extend the hold until which date? Use YYYY-MM-DD.",
      current,
    );
    if (!date) return;
    const reason = prompt("Record the reason for this extension.");
    if (!reason) return;
    await changeReservation(item, "EXTEND", { holdExpiresAt: `${date}T23:59:59.999+02:00`, reason });
  }
  async function expire(item: Reservation) {
    if (lifecycleRequest.current || lifecycleBlocked) return;
    if (
      !confirm(
        `Expire the overdue reservation for unit ${item.unit.number} and release the unit?`,
      )
    )
      return;
    const reason = prompt(
      "Record the reason for expiring this reservation.",
      "Hold expired without conversion",
    );
    if (!reason) return;
    await changeReservation(item, "EXPIRE", { reason });
  }
  return (
    <div className="page-stack reservations-workspace">
      <PageHeader
        eyebrow="Lead to lease"
        title="Reservations & holds"
        description="Reserve available units, monitor hold expiry and convert confirmed reservations into move-ins."
        action={
          <button
            className="button button-primary"
            data-guide="reservation-create"
            onClick={() => {
              setDialog(true);
              setError("");
            }}
            disabled={
              lifecycleBusy || lifecycleBlocked ||
              !data.facilities.some((facility) => facility.units.length) ||
              !data.customers.length
            }
          >
            <Plus size={16} />
            New reservation
          </button>
        }
      />
      <div>
        <button className="button button-secondary" disabled={readBusy || busy || lifecycleBusy} onClick={() => void load()}>Refresh reservations</button>
        {readBusy ? <p role="status">Loading reservations…</p> : null}
        {readError ? <p className="form-error" role="alert">{readError}</p> : null}
        {signedOut ? <Link className="button button-primary" href="/login">Sign in</Link> : null}
      </div>
      {error && !dialog ? <p className="form-error" role="alert">{error}</p> : null}
      {lifecycleBlocked ? <button className="button button-secondary" disabled={readBusy || lifecycleBusy} onClick={() => void load()}>Review reservation status</button> : null}
      {lifecycleBusy ? <p role="status">Saving reservation change…</p> : null}
      {notice ? <p className="form-success" role="status">{notice}</p> : null}
      <section className="summary-strip">
        {[
          [
            "Active holds",
            data.reservations.filter((item) => item.status === "ACTIVE").length,
          ],
          ["Expiring / overdue", expiring],
          [
            "Converted",
            data.reservations.filter((item) => item.status === "CONVERTED")
              .length,
          ],
          [
            "Available units",
            data.facilities.reduce(
              (sum, facility) => sum + facility.units.length,
              0,
            ),
          ],
        ].map(([label, count]) => (
          <div className="summary-cell" key={label}>
            <span>{label}</span>
            <strong>{loaded ? count : "—"}</strong>
          </div>
        ))}
      </section>
      <section className="panel reservation-toolbar" data-guide="reservation-filters">
        <label>
          Store
          <select
            value={facilityId}
            onChange={(event) => setFacilityId(event.target.value)}
          >
            <option value="">All permitted stores</option>
            {data.facilities.map((facility) => (
              <option value={facility.id} key={facility.id}>
                {facility.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">All statuses</option>
            {["ACTIVE", "CONVERTED", "CANCELLED", "EXPIRED"].map((item) => (
              <option value={item} key={item}>
                {item.toLowerCase()}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Search</span>
          <span className="toolbar-search">
            <Search size={15} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Customer, unit or type"
            />
          </span>
        </label>
      </section>
      <section className="panel" data-guide="reservation-list">
        {!visible.length ? <p className="empty-cell">{loaded ? "No reservations match these filters." : readBusy ? "Loading reservations…" : "Reservation records are unavailable."}</p> : <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Store</th>
                <th>Unit</th>
                <th>Quoted rate</th>
                <th>Hold expires</th>
                <th>Intended move-in</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {visible.length ? (
                visible.map((item) => {
                  const overdue =
                    item.status === "ACTIVE" &&
                    item.holdExpiresAt &&
                    new Date(item.holdExpiresAt).getTime() < now;
                  return (
                    <tr key={item.id}>
                      <td className="primary-cell">
                        {customerName(item.customer)}
                        <small>
                          {item.customer.phone || item.customer.email}
                        </small>
                      </td>
                      <td>{item.facility.name}</td>
                      <td>
                        <strong>{item.unit.number}</strong>{item.productLine === "MICRO_WAREHOUSE" && <small>Micro Warehousing</small>}
                        <small>{item.unit.unitType.name}</small>
                      </td>
                      <td>
                        R{" "}
                        {Number(item.quotedRate).toLocaleString("en-ZA", {
                          minimumFractionDigits: 2,
                        })}
                      </td>
                      <td className={overdue ? "reservation-overdue" : ""}>
                        {formatDate(item.holdExpiresAt)}
                        {overdue ? <small>Overdue</small> : null}
                      </td>
                      <td>{formatDate(item.intendedMoveIn)}</td>
                      <td>
                        <StatusPill
                          tone={
                            item.status === "ACTIVE"
                              ? overdue
                                ? "warning"
                                : "positive"
                              : "neutral"
                          }
                        >
                          {item.status === "CONVERTED" && item.convertedTenancy?.status === "DRAFT" ? "Move-in draft" : item.status}
                        </StatusPill>
                      </td>
                      <td>
                        {canReviewPrices?<Link href={`/reservations/prices?reference=${encodeURIComponent(item.id)}`} className="reservation-price-review"><Tags size={16} aria-hidden="true"/><span>Price review</span></Link>:null}
                        {item.status === "CONVERTED" && <Link className="reservation-action reservation-action--move-in"
                          href={"/operations/move-in?reservation=" + encodeURIComponent(item.id)}>
                          {item.convertedTenancy?.status === "DRAFT" ? "Review or cancel draft" : "Review move-in"}</Link>}
                        {item.status === "ACTIVE" ? (
                          <div className="reservation-actions">
                            <Link
                              href={`/operations/move-in?reservation=${encodeURIComponent(item.id)}`}
                              className="reservation-action reservation-action--move-in"
                            >
                              <LogIn size={16} aria-hidden="true"/><span>Move in</span>
                            </Link>
                            <button
                              className="reservation-action reservation-action--extend"
                              onClick={() => void extend(item)}
                              disabled={lifecycleBusy || lifecycleBlocked || busy}
                            >
                              <CalendarPlus size={16} aria-hidden="true"/><span>Extend</span>
                            </button>
                            {overdue ? (
                              <button
                                className="reservation-action reservation-action--expire"
                                onClick={() => void expire(item)}
                                disabled={lifecycleBusy || lifecycleBlocked || busy}
                              >
                                <ClockAlert size={16} aria-hidden="true"/><span>Expire</span>
                              </button>
                            ) : null}
                            <button
                              className="reservation-action reservation-action--cancel"
                              onClick={() => void cancel(item)}
                              disabled={lifecycleBusy || lifecycleBlocked || busy}
                            >
                              <XCircle size={16} aria-hidden="true"/><span>Cancel</span>
                            </button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={8} className="empty-cell">
                    {loaded ? "No reservations match these filters." : readBusy ? "Loading reservations…" : "Reservation records are unavailable."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>}
      </section>
      {dialog ? (
        <ReservationDialog
          data={data}
          defaultCustomerId={initialCustomerId}
          defaultFacilityId={facilityId || data.facilities[0]?.id || ""}
          busy={busy}
          error={createBlocked ? uncertainCreate : error}
          blocked={createBlocked}
          review={() => void load()}
          close={() => setDialog(false)}
          create={create}
        />
      ) : null}
    </div>
  );
}

function ReservationDialog({
  data,
  defaultCustomerId,
  defaultFacilityId,
  busy,
  error,
  close,
  create,
  blocked,
  review,
}: {
  data: Payload;
  defaultCustomerId: string;
  defaultFacilityId: string;
  busy: boolean;
  error: string;
  close: () => void;
  create: (form: FormData) => void;
  blocked: boolean;
  review: () => void;
}) {
  const [facilityId, setFacilityId] = useState(defaultFacilityId);
  const units =
    data.facilities.find((facility) => facility.id === facilityId)?.units ?? [];

  const [defaultExpiry] = useState(() =>
    new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
  );
  return (
    <div className="modal-backdrop">
      <div className="modal-card reservation-modal">
        <button className="modal-close" onClick={close} disabled={busy} aria-label="Close reservation form">
          <X size={18} />
        </button>
        <p className="eyebrow">Inventory hold</p>
        <h2>New reservation</h2>
        <form onSubmit={event => { event.preventDefault(); create(new FormData(event.currentTarget)); }} className="inventory-form">
          <label>
            Store
            <select
              name="facilityId"
              value={facilityId}
              onChange={(event) => {
                const next = event.target.value;
                setFacilityId(next);

              }}
            >
              {data.facilities.map((facility) => (
                <option value={facility.id} key={facility.id}>
                  {facility.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Customer
            <select name="customerId" required defaultValue={defaultCustomerId}>
              <option value="">Select customer</option>
              {data.customers.map((customer) => (
                <option value={customer.id} key={customer.id}>
                  {customerName(customer)}
                </option>
              ))}
            </select>
          </label>
          <div className="inventory-form-wide"><ReservationUnitPicker key={facilityId} units={units} maps={data.facilities.find(f=>f.id===facilityId)?.maps ?? []} multiple/></div>
          <label>
            Hold expires
            <input
              name="holdExpiresAt"
              type="date"
              defaultValue={defaultExpiry}
            />
          </label>
          <label>
            Intended move-in
            <input name="intendedMoveIn" type="date" />
          </label>
          {error ? (
            <p className="form-error inventory-form-wide" role="alert">{error}</p>
          ) : null}
          <div className="form-actions inventory-form-wide">
            <button
              type="button"
              className="button button-secondary"
              onClick={close}
              disabled={busy}
            >
              Cancel
            </button>
            <button
              className="button button-primary"
              disabled={busy || blocked || !units.length}
            >
              <CalendarCheck size={15} />
              {busy ? "Reserving…" : "Reserve selected units"}
            </button>
            {blocked ? <button type="button" className="button button-secondary" onClick={review}>Review reservations</button> : null}
          </div>
        </form>
      </div>
    </div>
  );
}
