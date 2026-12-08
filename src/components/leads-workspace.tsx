"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpRight, BarChart3, CalendarClock, ChevronLeft, ChevronRight, CircleX, Plus, Search, Users, X } from "lucide-react";
import { EnquiryLocationFields, enquiryLocationFromForm } from "./enquiry-location-fields";
import { enquiryLocationReport, type EnquiryLocationRecord } from "@/lib/enquiry-location";
import { MarketProfileSummary } from "./market-profile-summary";
import { discoverySources, type LeadMarketProfile } from "@/lib/lead-market-profile";
import { LEAD_SOURCES, leadSourceLabel, websiteSourceLabel } from "@/lib/lead-sources";
import { LeadLeaseJourney, type JourneyBooking } from "@/components/lead-lease-journey";
import { MarketingDialog } from "@/components/marketing-dialog";
import { LeadCustomerPicker } from "@/components/lead-customer-picker";
import { ReservationUnitPicker, type ReservationMap } from "@/components/reservation-unit-picker";
import { leadLossCategory, leadReport, leadStages, stageLabels } from "@/lib/lead-reporting";
import { hasLeadLossReason, isTestEnquiryReason, leadLossReasons } from "@/lib/lead-loss-reason";
import type { SavedLeadAttribution } from "@/lib/lead-attribution";
import { leadPriority, priorityLabels } from "@/lib/lead-priority";
import { formatSouthAfricaDate, formatSouthAfricaDateTime, southAfricaDateKey } from "@/lib/south-africa-time";

type Lead = { enquiryLocation?: EnquiryLocationRecord | null; productLine?: string; businessDetails?: {companyName?:string;registrationNumber?:string;taxNumber?:string;intendedUse?:string}; marketProfile?: LeadMarketProfile | null; id: string; stage: string; lossReason?: string | null; source: string; createdAt: string; originalSubmissionDate?: string | null; updatedAt: string; notes: string | null; expectedMoveIn: string | null; nextActionAt: string | null; assignedToId: string | null;
  customer: { id: string; firstName: string; lastName: string; companyName: string | null; email: string | null; phone: string | null } | null;
  facility: { id: string; name: string }; desiredUnitType: { name: string } | null; assignedTo: { id: string; name: string } | null;
  attribution: SavedLeadAttribution | null; reservations: JourneyBooking[] };
type Workspace = { canDeleteTests: boolean; leads: Lead[]; count: number; nextCursor: [string, string] | null; facilities: { id: string; name: string; canCreate: boolean; canManage: boolean; canReserve: boolean }[]; staff: { id: string; name: string; facilityIds: (string | null)[] }[] };
const pageSize = 50;
const name = (lead: Lead) => lead.customer?.companyName || `${lead.customer?.firstName ?? ""} ${lead.customer?.lastName ?? ""}`.trim() || "Unlinked enquiry";
const money = (n: number) => new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR", maximumFractionDigits: 0 }).format(n);
const dateInput = (value: string | null) => value ? new Date(new Date(value).getTime()+2*3600000).toISOString().slice(0,16) : "";
async function request(url: string, body: unknown, method = "POST") { const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); const result = await response.json(); if (!response.ok) throw new Error(result.error?.message || "Could not save. Refresh and try again."); return result; }

async function fetchLeadsWorkspace(workspaceUrl: string, signal?: AbortSignal) {
  const url = new URL(workspaceUrl, window.location.origin);
  async function fetchPage() {
    const response = await fetch(url, { cache: "no-store", signal });
    if (!response.ok) throw new Error("Could not load leads. Refresh or check your access.");
    const result: { data: Workspace } = await response.json();
    return result.data;
  }
  const firstPage = await fetchPage();
  const leads = [...firstPage.leads];
  let cursor = firstPage.nextCursor;
  while (cursor) {
    url.searchParams.set("before", cursor[0]);
    url.searchParams.set("beforeId", cursor[1]);
    const nextPage = await fetchPage();
    leads.push(...nextPage.leads);
    cursor = nextPage.nextCursor;
  }
  return { ...firstPage, leads, nextCursor: null };
}

function LeadStageFields({ lead, disabled }: { lead: Lead; disabled: boolean }) {
  const saved = lead.stage === "LOST" && hasLeadLossReason(lead.lossReason) ? lead.lossReason!.trim() : "";
  const savedCategory = leadLossReasons.find(reason => saved === reason || saved.startsWith(reason + ": "));
  const [stage, setStage] = useState(lead.stage);
  const [reason, setReason] = useState<string>(savedCategory ?? saved);

  return <>
    <label>Sales stage<select aria-label="Sales stage" name="stage" value={stage} onChange={event => setStage(event.target.value)} disabled={disabled}>
      {leadStages.map(value => <option key={value} value={value} disabled={["RESERVED", "WON", "HANDOVER_REVIEW"].includes(value) && value !== lead.stage}>{stageLabels[value]}</option>)}
    </select></label>
    {stage === "LOST" && <>
      {lead.stage === "LOST" && !saved && <p className="leads-caption">This closed enquiry needs a loss reason.</p>}
      <label>Reason lost<select aria-label="Reason lost" name="lossReason" value={reason} onChange={event => setReason(event.target.value)} disabled={disabled} required>
        <option value="">Choose a reason</option>
        {saved && !savedCategory && <option value={saved}>{saved}</option>}
        {leadLossReasons.map(value => <option key={value}>{value}</option>)}
      </select></label>
      <label>{reason === "Other" ? "Loss notes (required)" : "Loss notes (optional)"}
        <textarea name="lossNotes" rows={2} maxLength={450} disabled={disabled} required={reason === "Other"}
          defaultValue={savedCategory ? saved.slice(savedCategory.length + 2) : ""}/>
      </label>
    </>}
  </>;
}

export function LeadsWorkspace({ initialCustomerId = "", initialLeadId = "", followupsDue = false, canReviewGoogle = false }: { initialCustomerId?: string; initialLeadId?: string; followupsDue?: boolean; canReviewGoogle?: boolean }) {
  const [checkedIds,setCheckedIds]=useState<string[]>([]);
  const [confirmingCancel,setConfirmingCancel]=useState<false | "cancel" | "delete">(false);
  function clearBulkSelection(){setCheckedIds([]);setConfirmingCancel(false);}
  const [submissionId,setSubmissionId]=useState("");
  const [newFacility,setNewFacility]=useState(""); const [newSource,setNewSource]=useState("Walk-in"); const [maps,setMaps]=useState<ReservationMap[]>([]);
  const [now,setNow]=useState<Date | null>(null);
  const workspaceUrl = `/api/v1/leads/workspace${followupsDue ? "?view=due" : ""}`;
  const [data, setData] = useState<Workspace | null>(null); const [error,setError]=useState(""); const [notice,setNotice]=useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [query,setQuery]=useState(""); const [facility,setFacility]=useState(""); const [stage,setStage]=useState("");
  const [period,setPeriod]=useState("all");
  const [lossFilter, setLossFilter] = useState("");
  const [page, setPage] = useState(1);
  function resetRegister(){clearBulkSelection();setPage(1);}
  function selectStage(value: string) {
    resetRegister();
    setLossFilter("");
    setStage(value);
  }
  const [selected,setSelected]=useState<Lead | null>(null); const [adding,setAdding]=useState(false); const [reserving,setReserving]=useState(false); const [busy,setBusy]=useState(false);
  const [history,setHistory]=useState<{id:string;at:string;actor:string;action:string;beforeStage:string|null;afterStage:string|null}[]|null>(null);
  const [saveRefreshRequired,setSaveRefreshRequired]=useState(false);
  const [journeyStep,setJourneyStep]=useState(1); const [journeyBooking,setJourneyBooking]=useState("");
  const [historyError,setHistoryError]=useState(false);
  useEffect(()=>{let active=true;if(selected)void fetch(`/api/v1/leads/${selected.id}`,{cache:"no-store"}).then(async r=>{if(!r.ok)throw Error();return r.json();}).then(result=>{if(active)setHistory(result.data);}).catch(()=>{if(active)setHistoryError(true);});return()=>{active=false;};},[selected]);
  const [units,setUnits]=useState<{id:string;number:string;monthlyRate:string;facilityId:string}[]>([]);
  const load = useCallback(async () => {
    const workspace = await fetchLeadsWorkspace(workspaceUrl);
    setData(workspace);
    setNow(new Date());
    return workspace;
  }, [workspaceUrl]);
  useEffect(() => {
    const controller = new AbortController();
    void fetchLeadsWorkspace(workspaceUrl, controller.signal).then(workspace => {
      if (controller.signal.aborted) return;
      setData(workspace);
      setNow(new Date());
      if (initialLeadId) {
        const lead = workspace.leads.find(l => l.id === initialLeadId);
        if (lead) setSelected(lead);
        else setError("This enquiry is unavailable or outside your access.");
      }
    }).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [initialLeadId, workspaceUrl]);
  const today = now ? Date.parse(southAfricaDateKey(now)) : NaN;
  const priorities = useMemo(() => new Map(
    (data?.leads ?? []).map(lead => [lead.id, leadPriority(lead, today)]),
  ), [data, today]);
  const search = query.trim().toLowerCase();
  const cohort = useMemo(() => (data?.leads ?? []).filter(lead => {
    if (initialCustomerId && lead.customer?.id !== initialCustomerId) return false;
    if (facility && lead.facility.id !== facility) return false;
    if (priorityFilter && (priorities.get(lead.id)?.band ?? "unscored") !== priorityFilter) return false;
    if (period !== "all" && Date.parse(lead.createdAt) < (now?.getTime() ?? 0) - Number(period) * 86400000) return false;
    if (!search) return true;
    const attribution = lead.attribution;
    const tracked = attribution?.method === "whatsapp_ad"
      ? [attribution.adId, "Meta"]
      : [attribution?.advertising?.campaign, attribution?.advertising?.content, attribution?.advertising?.term, attribution?.landingPage, attribution?.conversionPage];
    return [name(lead), lead.lossReason, lead.customer?.email, lead.customer?.phone, lead.source, attribution?.source, ...tracked, lead.assignedTo?.name]
      .join(" ").toLowerCase().includes(search);
  }), [data, initialCustomerId, facility, priorityFilter, priorities, period, now, search]);
  const filtered = cohort.filter(lead => {
    if (stage === "active") return lead.stage !== "LOST";
    if (stage === "open") return !["WON", "LOST"].includes(lead.stage);
    if (stage && lead.stage !== stage) return false;
    return !lossFilter || leadLossCategory(lead.lossReason) === lossFilter;
  });
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const firstRow = (currentPage - 1) * pageSize;
  const shown = filtered.slice(firstRow, firstRow + pageSize);
  function changePage(next: number) {
    clearBulkSelection();
    setPage(next);
    document.getElementById("enquiry-register-title")?.focus();
  }
  const cancelBlocker = (lead: Lead) => {
    if (lead.stage === "LOST") {
      if (!data?.canDeleteTests) return "Only the organisation owner can permanently delete test enquiries";
      if (lead.source === "Staff training only") return "Keep this enquiry for shared training balance access";
      if (!isTestEnquiryReason(lead.lossReason)) return "Set the loss reason to Test enquiry for a confirmed test";
    } else if (!data?.facilities.find(f => f.id === lead.facility.id)?.canManage) {
      return "No permission to manage this enquiry";
    }
    if (["RESERVED", "WON"].includes(lead.stage) || lead.reservations.some(r => ["ACTIVE", "CONVERTED"].includes(r.status))) {
      return "Manage its booking through Reservations and Move-in first";
    }
    return "";
  };
  const eligible = shown.filter(lead=>!cancelBlocker(lead));
  const checked = eligible.filter(lead=>checkedIds.includes(lead.id));
  const deleting = confirmingCancel === "delete";
  const canCancel = checked.length > 0 && checked.every(l=>l.stage!=="LOST");
  const canDelete = data?.canDeleteTests && checked.length > 0 && checked.every(l => l.stage === "LOST");
  async function cancelTests(){
    if(busy||saveRefreshRequired||!checked.length)return;
    setBusy(true);setError("");setNotice("");
    try{
      const response=await fetch("/api/v1/leads/cancel-tests",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({confirmed:true,operation:deleting?"delete":"cancel",leads:checked.map(({id,updatedAt})=>({id,updatedAt}))})});
      const result=await response.json();
      if(!response.ok){
        if(response.status>=500)setSaveRefreshRequired(true);
        setError(result.error?.message||"Change could not be confirmed. Reload before trying again.");
        return;
      }
      clearBulkSelection();setNotice(deleting?`${result.data.count} test enquiries permanently deleted.`:`${result.data.count} test enquiries closed as Lost.`);
      try{await load();}catch{setSaveRefreshRequired(true);setError("Saved, but the refreshed worklist could not be loaded. Reload before making another change.");}
    }catch{setSaveRefreshRequired(true);setError("Change could not be confirmed. Reload and check the saved enquiries before trying again.");}
    finally{setBusy(false);}
  }
  const report=useMemo(()=>leadReport(cohort,now??new Date(0)),[cohort,now]);
  const maxStage=Math.max(1,...report.stages.map(s=>s.count));const maxWeek=Math.max(1,...report.weeks.map(w=>w.count));
  async function act(operation:()=>Promise<unknown>, message:string, nextStep?:number) {
    if(busy || saveRefreshRequired)return;
    setBusy(true);setError("");setNotice("");
    try {
      const saved=await operation() as {data?:{id?:string}};
      const leadId=selected?.id ?? (adding?saved.data?.id:undefined);
      if(!nextStep)setSelected(null);
      setAdding(false);setReserving(false);setNotice(message);
      try {
        const refreshed=await load();
        if(nextStep){
          const lead=refreshed.leads.find(l=>l.id===leadId);
          if(!lead)throw Error("SAVED_LEAD_UNAVAILABLE");
          setSelected(lead);setJourneyStep(nextStep);
        }
      } catch {setSaveRefreshRequired(true);setError("Saved, but the refreshed worklist could not be loaded. Reload before making another change.");}
    } catch(e){setError(e instanceof Error?e.message:"Save failed. Refresh before trying again.");}
    finally {setBusy(false);}
  }
  function saveAssignment(form: HTMLFormElement | null) {
    if (!selected || !form) return;
    const value = new FormData(form).get("assignedToId");
    if (typeof value !== "string") return;
    void act(() => request(`/api/v1/leads/${selected.id}`, {
      updatedAt: selected.updatedAt, assignedToId: value || null,
    }, "PATCH"), "Enquiry owner saved.", 1);
  }
  async function openReserve() {if(!selected)return;setBusy(true);setError("");try{const r=await fetch("/api/v1/reservations",{cache:"no-store"});if(!r.ok)throw Error("Could not load available units.");const result=await r.json();setUnits(result.data.facilities.flatMap((f:{id:string;units:{id:string;number:string;monthlyRate:string}[]})=>f.id===selected.facility.id?f.units.map(u=>({...u,facilityId:f.id})):[]));setMaps(result.data.facilities.find((f:{id:string})=>f.id===selected.facility.id)?.maps ?? []);setReserving(true);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  const canManage=selected && data?.facilities.find(f=>f.id===selected.facility.id)?.canManage;
  return <div className="page-stack leads-workspace">
    <header className="leads-heading page-header"><div><h1>Leads &amp; sales performance</h1><p>Track enquiries from first contact to move-in, and see why leads were lost.</p></div><div className="leads-hero-actions"><div className="form-actions">{data?.facilities.some(f=>f.canReserve)&&<a className="button button-secondary" href="/operations/walk-in">Start walk-in on tablet</a>}<button className="button button-primary" disabled={!data?.facilities.some(f=>f.canCreate)} onClick={()=>{setAdding(true);setSubmissionId(crypto.randomUUID());setError("");}}><Plus size={17}/> Add enquiry</button></div>{canReviewGoogle && <a href="/leads/google-review" className="leads-google-link">Review held Google Ads enquiries <ArrowUpRight size={14}/></a>}</div></header>
    {error&&<p className="form-error" role="alert">{error}</p>}{saveRefreshRequired&&<button className="button button-secondary" onClick={()=>window.location.reload()}>Reload saved enquiries</button>}{notice&&<p className="leads-notice" role="status">{notice}</p>}
    {!data ? <section className="panel"><p>{error?"Leads are unavailable. No figures are shown.":"Loading your sales workspace…"}</p></section> : <>
    {followupsDue&&<p className="leads-caption">Open enquiries due today or overdue. Saving a new follow-up date updates this manager reminder automatically. <a href="/leads">Show all enquiries</a></p>}
    {initialCustomerId&&<p className="leads-caption">Showing enquiries linked to this customer. <a href="/leads">Show all customers</a></p>}

    {data.count>data.leads.length&&<p className="leads-caption">Loaded {data.leads.length} enquiries. The record count changed during loading. Refresh to update the dashboard.</p>}
    <section className="leads-filters" aria-label="Filter leads"><label className="leads-search"><Search size={16}/><input aria-label="Search leads" placeholder="Search enquiries or loss reasons" value={query} onChange={e=>{resetRegister();setQuery(e.target.value);}}/></label><label>Store<select aria-label="Filter store" value={facility} onChange={e=>{resetRegister();setFacility(e.target.value);}}><option value="">All stores</option>{data.facilities.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label><label>Created<select aria-label="Filter period" value={period} onChange={e=>{resetRegister();setPeriod(e.target.value);}}><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last year</option><option value="all">All time</option></select></label><label>Stage<select aria-label="Filter stage" value={stage} onChange={e=>selectStage(e.target.value)}><option value="">All stages</option><option value="open">Open opportunities</option><option value="active">Hide lost enquiries</option>{leadStages.map(s=><option key={s} value={s}>{stageLabels[s]}</option>)}</select></label>
      <label>Priority<select aria-label="Filter priority" value={priorityFilter} onChange={e=>{resetRegister();setPriorityFilter(e.target.value);}}>
        <option value="">All priorities</option>
        {Object.entries(priorityLabels).map(([band,label])=><option key={band} value={band}>{label}</option>)}
        <option value="unscored">No score</option>
      </select></label>
    </section>
    <section className="leads-kpis" aria-label="Sales summary">
      {[
        { label: "All enquiries", value: report.total, caption: "All sales stages", icon: Users, view: "", tone: "all" },
        { label: "Open opportunities", value: report.open, caption: "Awaiting a sales outcome", icon: BarChart3, view: "open", tone: "open" },
        { label: "Moved in", value: report.won, caption: `${report.conversionRate}% of all enquiries`, icon: ArrowUpRight, view: "WON", tone: "won" },
        { label: "Lost", value: report.lost, caption: "Closed without a move-in", icon: CircleX, view: "LOST", tone: "lost" },
        { label: "Overdue follow-ups", value: report.overdue, caption: "Open enquiries past their follow-up", icon: CalendarClock, tone: "overdue" },
      ].map(({ label, value, caption, icon: Icon, view, tone }) => {
        const content = <><span className="leads-kpi-top"><span>{label}</span><span className="leads-kpi-icon"><Icon size={17} aria-hidden="true"/></span></span><strong>{value}</strong><span className="leads-kpi-caption">{caption}</span></>;
        return view === undefined
          ? <article className="leads-kpi" data-tone={tone} key={tone}>{content}</article>
          : <button type="button" className="leads-kpi" data-tone={tone} key={tone} aria-pressed={stage === view && !lossFilter} onClick={()=>selectStage(view)}>{content}</button>;
      })}
    </section>
    <div className="leads-charts leads-overview">
      <section className="panel leads-chart">
        <div className="leads-section-title"><h2>Sales pipeline</h2><span>{money(report.pipelineValue)}<small>Monthly rent in active holds</small></span></div>
        <p className="leads-caption">Select a stage to filter the register.</p>
        <div className="leads-stage-bars">{report.stages.map(s=><button key={s.stage} data-stage={s.stage} onClick={()=>selectStage(stage===s.stage?"":s.stage)} aria-pressed={stage===s.stage && !lossFilter}><span>{s.label}</span><i><b style={{width:`${s.count/maxStage*100}%`}}/></i><strong>{s.count}</strong></button>)}</div>
      </section>
      <div className="leads-overview-side">
        <section className="panel leads-chart leads-trend">
          <h2>New enquiries</h2><p className="leads-caption">Last eight weeks by creation date</p>
          <div className="leads-week-bars" role="img" aria-label={report.weeks.map(w=>`${w.label}: ${w.count}`).join(", ")}>{report.weeks.map(w=><div key={w.label}><strong>{w.count}</strong><i style={{height:`${Math.max(2,w.count/maxWeek*72)}px`}}/><span>{w.label.slice(8)}/{w.label.slice(5,7)}</span></div>)}</div>
        </section>
        <section className="panel leads-chart leads-loss">
          <div className="leads-section-title"><h2>Reasons lost</h2><button type="button" className="text-button" onClick={()=>selectStage("LOST")}>Show all lost <ArrowUpRight size={14}/></button></div>
          {report.lossReasons.length ? <ul>{report.lossReasons.map(({ label, count })=><li key={label}><button type="button" aria-pressed={lossFilter === label} onClick={()=>{selectStage("LOST");setLossFilter(lossFilter === label ? "" : label);}}><span>{label}</span><strong>{count}</strong></button></li>)}</ul> : <p className="leads-caption">No lost enquiries in this selection.</p>}
        </section>
      </div>
    </div>
    <section className="panel leads-register" aria-labelledby="enquiry-register-title"><div className="leads-section-title"><div><h2 id="enquiry-register-title" tabIndex={-1}>Enquiry register <span className="leads-count">{filtered.length}</span></h2><p className="leads-caption" role="status">{stage === "active" ? "All except Lost" : stage === "open" ? "Open opportunities" : stageLabels[stage] ?? "All stages"}{lossFilter && ` · ${lossFilter}`}</p></div><button className="text-button" onClick={()=>{selectStage("");setQuery("");setFacility("");setPriorityFilter("");setPeriod("all");}}>Reset filters</button></div>
      <details className="leads-scoring-guide">
        <summary>How priority is scored</summary>
        <p><strong>Hot 75–100 · Warm 45–74.</strong> Under 45, Qualify means timing or contact needs confirming. Cold means both are recorded. Needs details means there are no points yet.</p>
        <ul>
          <li>Channel gives up to 25 points. WhatsApp, phone, walk-in and booking or viewing requests earn 20. A Google Ads form or website quote earns 15. A Facebook or Instagram ad form earns 10.</li>
          <li>For a separate tracked touch, Google Search ads add 5, other Google paid clicks or Google organic search add 3, and Meta ads add 2. Native ad forms already include their source in their route points.</li>
          <li>Move-in timing earns 25 within 3 days, 20 within 4–7 days, 12 within 8–30 days or 5 after 30 days. An urgent move-in receives at least 75 overall.</li>
          <li>Sales progress gives 10 for a new contactable enquiry, 12 for Contacted, 13 for Qualified, 14 for Quoted and 15 for Viewing booked.</li>
          <li>A recorded unit type gives 15. A specific storage requirement in an intake answer gives 10 when the unit type is still open. A saved phone number and email give 5 each.</li>
          <li>Enquiry age earns 10 today, 7 at 1–3 days old, 4 at 4–7 days, 2 at 8–14 days and 0 after that. Imported enquiries use the verified original submission date where available.</li>
        </ul>
      </details>{data.facilities.some(f=>f.canManage)&&<div className="leads-bulk-actions" data-active={checked.length>0}><label><input type="checkbox" aria-label="Select all eligible enquiries shown" checked={eligible.length>0&&checked.length===eligible.length} disabled={busy||saveRefreshRequired||!eligible.length} onChange={e=>setCheckedIds(e.target.checked?eligible.map(lead=>lead.id):[])}/> Select all</label><span className="leads-selection-count" role="status">{checked.length} selected</span><div className="leads-selection-actions"><button className="button button-secondary" disabled={busy||saveRefreshRequired||!canCancel} onClick={()=>{setError("");setConfirmingCancel("cancel");}}>Cancel selected tests</button>{data.canDeleteTests&&<button className="button button-secondary" disabled={busy||saveRefreshRequired||!canDelete} onClick={()=>{setError("");setConfirmingCancel("delete");}}>Delete selected tests permanently</button>}{checked.length>0&&<button className="text-button" disabled={busy} onClick={clearBulkSelection}>Clear selection</button>}</div><p className="leads-caption">{data.canDeleteTests ? "Filter Stage to Lost to delete enquiries marked Test. Cancelled and expired bookings are kept and unlinked." : "Select open test enquiries to close them as Lost."}</p></div>}<div className="table-wrap"><table className="data-table"><thead><tr><th>Customer &amp; contact</th><th>Requirement</th><th>Source</th><th>Stage</th><th>Priority score</th><th>Owner / next action</th><th>Created</th><th/></tr></thead><tbody>{shown.map(l=>{
      const priority = priorities.get(l.id);
      return <tr key={l.id} data-priority={priority?.band} data-selected={checked.some(lead=>lead.id===l.id)}><td><div className="leads-customer-cell">{data.facilities.some(f=>f.canManage)&&<label className="leads-row-select" title={cancelBlocker(l)||"Select this test enquiry"}><input type="checkbox" aria-label={`Select enquiry ${name(l)} (${l.id})`} aria-describedby={cancelBlocker(l)?`cancel-blocker-${l.id}`:undefined} checked={checked.some(lead=>lead.id===l.id)} disabled={busy||saveRefreshRequired||!!cancelBlocker(l)} onChange={e=>setCheckedIds(ids=>e.target.checked?[...ids,l.id]:ids.filter(id=>id!==l.id))}/>{cancelBlocker(l)&&<span id={`cancel-blocker-${l.id}`} hidden>{cancelBlocker(l)}</span>}</label>}<button className="leads-name" onClick={()=>{setSelected(l);setJourneyStep(1);setJourneyBooking("");setHistory(null);setHistoryError(false);setReserving(false);setError("");}}>{name(l)}</button><span className="secondary-cell">{l.customer?.email || "No email"}</span><span className="secondary-cell">{l.customer?.phone || "No phone"}</span></div></td><td>{l.facility.name}{l.productLine === "MICRO_WAREHOUSE" && <span className="secondary-cell">Micro Warehousing</span>}<span className="secondary-cell">{l.desiredUnitType?.name || "Requirements in notes"}</span><span className="secondary-cell">{l.expectedMoveIn?`Move-in ${formatSouthAfricaDate(l.expectedMoveIn)}`:"Move-in not set"}</span></td><td>{l.attribution?websiteSourceLabel(l.attribution):leadSourceLabel(l.source)}{l.attribution&&<span className="secondary-cell">Enquiry source: {leadSourceLabel(l.source)}</span>}<span className="secondary-cell">{l.attribution?.method === "whatsapp_ad" ? `Click-to-WhatsApp ad ${l.attribution.adId}` : l.attribution?.advertising?.campaign}</span><span className="secondary-cell">{l.attribution?.method !== "whatsapp_ad" && l.attribution?.advertising?.content}</span><span className="secondary-cell">{l.attribution?.method !== "whatsapp_ad" && (l.attribution?.landingPage || "Landing page unknown")}</span></td><td><span className={`leads-stage leads-stage-${l.stage.toLowerCase()}`}>{stageLabels[l.stage]}</span>{l.stage==="LOST"&&<span className="secondary-cell">{hasLeadLossReason(l.lossReason) ? l.lossReason : "Reason required"}</span>}</td>
        <td className="leads-priority-cell">{priority ? <>
          <strong className="leads-priority-label">{priorityLabels[priority.band]}</strong>
          {priority.score !== null && <details className="leads-score-details">
            <summary className="secondary-cell">{priority.score}/100{priority.urgent && " · Urgent move-in"}</summary>
            <dl>
              <dt>Enquiry route</dt><dd>{priority.breakdown.route}</dd>
              <dt>Acquisition source</dt><dd>{priority.breakdown.acquisition}</dd>
              <dt>Sales progress</dt><dd>{priority.breakdown.intent}</dd>
              <dt>Storage requirement</dt><dd>{priority.breakdown.requirements}</dd>
              <dt>Phone</dt><dd>{priority.breakdown.phone}</dd>
              <dt>Email</dt><dd>{priority.breakdown.email}</dd>
              <dt>Move-in timing</dt><dd>{priority.breakdown.timing}</dd>
              <dt>Enquiry age</dt><dd>{priority.breakdown.freshness}</dd>
              {priority.breakdown.urgencyAdjustment > 0 && <><dt>Urgency adjustment</dt><dd>{priority.breakdown.urgencyAdjustment}</dd></>}
            </dl>
          </details>}
          {priority.timingUnconfirmed && priority.band !== "unknown" && <span className="secondary-cell">Timing to confirm</span>}
          {priority.contactToConfirm && priority.band !== "unknown" && <span className="secondary-cell">Contact to confirm</span>}
        </> : <span aria-label="No priority score">—</span>}</td>
        <td>{l.assignedTo?.name||"Unassigned"}<span className="secondary-cell">{l.nextActionAt?formatSouthAfricaDateTime(l.nextActionAt):"No follow-up scheduled"}</span></td><td>{formatSouthAfricaDate(l.createdAt)}{l.originalSubmissionDate&&<span className="secondary-cell">Received {formatSouthAfricaDate(l.originalSubmissionDate)}</span>}</td><td><button className="leads-open" aria-label={`Open ${name(l)}`} onClick={()=>{setSelected(l);setJourneyStep(1);setJourneyBooking("");setHistory(null);setHistoryError(false);setReserving(false);setError("");}}><ChevronRight size={18}/></button></td></tr>;
    })}{!filtered.length&&<tr><td colSpan={8} className="empty-cell">No enquiries match these filters.</td></tr>}</tbody></table></div>{pageCount > 1 && <nav className="leads-pagination" aria-label="Enquiry register pages">
      <span aria-live="polite">{firstRow + 1}–{firstRow + shown.length} of {filtered.length} enquiries</span>
      <div>
        <button type="button" className="button button-secondary" disabled={busy || currentPage === 1} onClick={()=>changePage(currentPage - 1)}><ChevronLeft size={16}/> Previous</button>
        <button type="button" className="button button-secondary" disabled={busy || currentPage === pageCount} onClick={()=>changePage(currentPage + 1)}>Next <ChevronRight size={16}/></button>
      </div>
    </nav>}</section>
    <details className="panel leads-more">
      <summary>Acquisition, customer profile and enquiry location</summary>
      <div className="page-stack">
    <div className="leads-charts"><section className="panel leads-chart"><p className="eyebrow">ACQUISITION</p><h2>Tracked origin</h2><p className="leads-caption">Consented website attribution where available. Unknown includes enquiries without a linked journey, including WhatsApp; it does not mean direct traffic.</p>{report.acquisition.length?<div className="leads-source-list">{report.acquisition.map(s=><div key={s.label}><span>{s.label}</span><strong>{s.total}<small>enquiries</small></strong><strong>{s.won}<small>moved in</small></strong><strong>{Math.round(s.won/s.total*100)}%<small>conversion</small></strong></div>)}</div>:<p className="leads-empty">No enquiries in this selection.</p>}</section>
    <section className="panel leads-chart"><p className="eyebrow">WEBSITE JOURNEYS</p><h2>Landing page → enquiry page</h2><p className="leads-caption">{report.attributed} of {report.total} enquiries have consented journey data. Submission is an enquiry or booking, not a completed lease.</p>{report.paths.length?<div className="leads-paths">{report.paths.slice(0,5).map(p=><div key={p.label}><span>{p.label}</span><strong>{p.count}</strong></div>)}</div>:<p className="leads-empty">No journey data yet. Older enquiries and visitors who decline analytics remain unattributed.</p>}</section></div>
    <section className="panel leads-chart"><p className="eyebrow">ENQUIRY RECORDS</p><h2>Recorded enquiry channels</h2><p className="leads-caption">These are recorded enquiry sources; WhatsApp, phone and email do not establish which advert led to an enquiry.</p>{report.channels.length?<div className="leads-source-list">{report.channels.map(s=><div key={s.label}><span>{s.label}</span><strong>{s.total}<small>enquiries</small></strong><strong>{s.won}<small>moved in</small></strong><strong>{Math.round(s.won/s.total*100)}%<small>conversion</small></strong></div>)}</div>:<p className="leads-empty">No enquiries in this selection.</p>}</section>
    <MarketProfileSummary caption="Uses the selected store, date and search filters. Missing responses remain unknown. Website attribution is shown separately below; gender is voluntary and never inferred." groups={[{title:"Storage use",rows:report.storageUses},{title:"How they heard about us",rows:report.discoverySources},{title:"Gender",rows:report.genders}]}/>

    <MarketProfileSummary caption="Optional customer-supplied enquiry origin in the selected store, date and search filters. Values are unverified; missing and historic responses stay unknown. Billing addresses and IP location are not used." groups={[{title:"Enquiry cities / towns",rows:enquiryLocationReport(cohort).cities},{title:"Enquiry provinces / regions",rows:enquiryLocationReport(cohort).provinces},{title:"Enquiry postal codes",rows:enquiryLocationReport(cohort).postalCodes}]}/>
      </div>
    </details>
    </>}
    {confirmingCancel&&<MarketingDialog busy={busy} onClose={()=>setConfirmingCancel(false)}><h2 id="marketing-form-title">{deleting?"Permanently delete":"Cancel"} {checked.length} selected test enquiries?</h2><p>{deleting?"These selected test enquiries will be permanently removed from enquiries and their totals. This cannot be undone. Customer records, bookings, tenancies and audit history are kept. Linked cancelled or expired bookings will be unlinked.":"These enquiries will be marked Lost and their follow-ups cleared. Customer records and enquiry history are kept. The enquiries remain visible in All stages and Lost."}</p><ul className="leads-cancel-review">{checked.map(lead=><li key={lead.id}><strong>{name(lead)}</strong><span>{lead.customer?.email||lead.customer?.phone||"No contact details"} · {lead.facility.name} · {formatSouthAfricaDate(lead.createdAt)}</span></li>)}</ul>{error&&<p className="form-error" role="alert">{error}</p>}<div className="form-actions"><button className="button button-secondary" disabled={busy} onClick={()=>setConfirmingCancel(false)}>Keep enquiries</button><button className="button button-primary" disabled={busy||saveRefreshRequired||!checked.length} onClick={()=>void cancelTests()}>{busy?"Saving...":deleting?"Delete permanently":"Confirm cancellation"}</button></div></MarketingDialog>}
    {selected&&<div className="modal-backdrop"><section className="modal-card leads-detail" role="dialog" aria-modal="true" aria-labelledby="lead-detail-title"><button className="modal-close" disabled={busy} onClick={()=>setSelected(null)} aria-label="Close enquiry"><X size={18}/></button><p className="eyebrow">ENQUIRY DETAILS</p><h2 id="lead-detail-title">{name(selected)}</h2><p className="modal-copy">{selected.facility.name} · {formatSouthAfricaDate(selected.createdAt)}</p><div className="leads-contact">{selected.customer?.email&&<a href={`mailto:${selected.customer.email}`}>{selected.customer.email}</a>}{selected.customer?.phone&&<a href={`tel:${selected.customer.phone}`}>{selected.customer.phone}</a>}</div>
    {error&&<p className="form-error" role="alert">{error}</p>}
    <LeadLeaseJourney bookings={selected.reservations} customerId={selected.customer?.id} step={journeyStep} setStep={setJourneyStep} bookingId={journeyBooking} setBookingId={setJourneyBooking} canReserve={Boolean(data?.facilities.find(f=>f.id===selected.facility.id)?.canReserve)} busy={busy||saveRefreshRequired} reserving={reserving} onReserve={()=>void openReserve()}/>
    <div hidden={journeyStep!==1}>
    {selected.attribution?.method === "whatsapp_ad" ? <div className="leads-journey"><strong>Meta paid ad → WhatsApp</strong><p>Ad ID {selected.attribution.adId}</p></div> : selected.attribution?<div className="leads-journey"><strong>{selected.attribution.source} / {selected.attribution.medium}</strong>{selected.attribution.advertising && <div><p>Campaign: {selected.attribution.advertising.campaign} ({selected.attribution.advertising.campaignId})</p><p>Creative / card: {selected.attribution.advertising.content || "Unknown"}</p><p>Ad: {selected.attribution.advertising.adId || "Unknown"} · Ad group / set: {selected.attribution.advertising.adGroupId || selected.attribution.advertising.adSetId || "Unknown"}</p><p>Keyword: {selected.attribution.advertising.term || "Unknown"}</p></div>}<p>Landing: {selected.attribution.landingPage}</p><p>Submitted on: {selected.attribution.conversionPage}</p><p>{selected.attribution.pages.join(" → ")}</p><small>Consented session; up to 12 public pages. No history before consent.</small></div>:<p className="leads-caption">Website journey unknown for this enquiry.</p>}
    {selected.productLine === "MICRO_WAREHOUSE" && <div className="leads-journey"><strong>Micro Warehousing · {selected.businessDetails?.companyName}</strong><p>Intended storage: {selected.businessDetails?.intendedUse || "Confirm with customer"}</p>{selected.businessDetails?.registrationNumber && <p>Company registration: {selected.businessDetails.registrationNumber}</p>}{selected.businessDetails?.taxNumber && <p>VAT number: {selected.businessDetails.taxNumber}</p>}</div>}
    {selected.customer&&<a className="leads-booking" href={`/tenants?customer=${encodeURIComponent(selected.customer.id)}`}>Open customer &amp; tenancy record<ArrowUpRight size={16}/></a>}
    </div>
    <div hidden={journeyStep!==2 || !reserving}>{reserving?<form className="leads-edit-form" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);if(!Number.isFinite(Number(f.get("quotedRate")))||Number(f.get("quotedRate"))<=0){setError("Enter a monthly quote greater than zero before reserving.");return;}void act(()=>request("/api/v1/reservations",{facilityId:selected.facility.id,customerId:selected.customer?.id,leadId:selected.id,unitId:f.get("unitId"),quotedRate:Number(f.get("quotedRate")),intendedMoveIn:f.get("intendedMoveIn")||undefined}),"Unit reserved. Continue to the lease agreement.",3);}}><h3>Reserve a unit for this enquiry</h3><ReservationUnitPicker units={units} maps={maps}/><label>Intended move-in<input name="intendedMoveIn" type="date" defaultValue={selected.expectedMoveIn?.slice(0,10)}/></label>{!units.length&&<p>No available units in this store.</p>}<button className="button button-primary" disabled={busy||!units.length}>Confirm reservation</button><button type="button" className="text-button" onClick={()=>{setReserving(false);setJourneyStep(1);}}>Back to enquiry</button></form>:null}</div><div hidden={journeyStep!==1}><form key={selected.id+selected.updatedAt} className="leads-edit-form" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);
    const reason = String(f.get("lossReason") ?? "");
    const lossNotes = String(f.get("lossNotes") ?? "").trim();
    const lossReason = lossNotes ? `${reason}: ${lossNotes}` : reason;
    if (f.get("stage") === "LOST" && (!reason || !hasLeadLossReason(lossReason))) {
      setError(reason === "Other" ? "Explain why the enquiry was lost when choosing Other." : "Choose a reason before marking this enquiry Lost.");
      return;
    }
    if (lossReason.length > 500) { setError("The loss reason and notes must be 500 characters or fewer."); return; }
    void act(()=>request(`/api/v1/leads/${selected.id}`,{enquiryLocation:enquiryLocationFromForm(f),marketProfile:{gender:f.get("gender"),storageUse:f.get("storageUse"),discoverySource:f.get("discoverySource")},updatedAt:selected.updatedAt,expectedMoveIn:f.get("expectedMoveIn")||null,stage:f.get("stage"),lossReason,notes:f.get("notes"),nextActionAt:f.get("nextActionAt")?new Date(`${f.get("nextActionAt")}:00+02:00`).toISOString():null},"PATCH"),followupsDue?"Follow-up saved. Manager reminders now use the saved date.":"Enquiry updated. Continue to choose the unit.",followupsDue || f.get("stage")==="LOST" ? undefined : 2);}}><LeadStageFields lead={selected} disabled={!canManage}/><p className="leads-caption">Reserved follows a real unit hold. Moved in follows completed handover. Active bookings control their own stage.</p><div className="leads-form-row"><label>Assigned owner<select aria-label="Assigned owner" name="assignedToId" key={selected.assignedToId ?? ""} defaultValue={selected.assignedToId||""} disabled={!canManage||busy}><option value="">Unassigned</option>{selected.assignedTo && !data?.staff.some(s=>s.id===selected.assignedToId&&s.facilityIds.includes(selected.facility.id))&&<option value={selected.assignedToId!} disabled>{selected.assignedTo.name} (access unavailable)</option>}{data?.staff.filter(s=>s.facilityIds.includes(null)||s.facilityIds.includes(selected.facility.id)).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>{canManage&&<button type="button" onClick={e=>saveAssignment(e.currentTarget.form)} className="button button-secondary" disabled={busy||saveRefreshRequired}>Save assignment</button>}</div><label>Needed date / expected move-in<input name="expectedMoveIn" type="date" defaultValue={selected.expectedMoveIn?.slice(0,10)||""} disabled={!canManage}/></label><p className="leads-caption">This updates the enquiry requirement. An existing booking or signed agreement keeps its own dates.</p><label>Next follow-up (South Africa time)<input name="nextActionAt" type="datetime-local" defaultValue={dateInput(selected.nextActionAt)} disabled={!canManage}/></label><div className="leads-form-row"><label>Storage use<select disabled={!canManage} name="storageUse" defaultValue={selected.marketProfile?.storageUse??'UNKNOWN'}><option value="UNKNOWN">Not recorded</option><option value="PERSONAL">Personal</option><option value="BUSINESS">Business</option><option value="MIXED">Personal and business</option></select></label><label>How did you hear about us?<select disabled={!canManage} name="discoverySource" defaultValue={selected.marketProfile?.discoverySource??'Unknown'}>{discoverySources.map(s=><option key={s}>{s}</option>)}</select></label><label>Gender — optional, self-reported<select disabled={!canManage} name="gender" defaultValue={selected.marketProfile?.gender??'UNKNOWN'}><option value="UNKNOWN">Not asked / not recorded</option><option value="FEMALE">Female</option><option value="MALE">Male</option><option value="SELF_DESCRIBED">Self-described</option><option value="PREFER_NOT_TO_SAY">Prefer not to say</option></select></label></div><EnquiryLocationFields value={selected.enquiryLocation} disabled={!canManage}/><label>Requirements &amp; sales notes<textarea name="notes" maxLength={2000} rows={5} defaultValue={selected.notes||""} disabled={!canManage}/></label><div className="leads-detail-actions">{canManage&&<button className="button button-primary" disabled={busy||saveRefreshRequired}>{busy?"Saving…":followupsDue?"Save follow-up":selected.stage==="LOST"?"Save enquiry":"Save & continue to unit"}</button>}{selected.customer&&data?.facilities.find(f=>f.id===selected.facility.id)?.canReserve&&!selected.reservations.some(r=>["ACTIVE","CONVERTED"].includes(r.status))&&<button type="button" className="button button-secondary" disabled={busy||saveRefreshRequired} onClick={()=>setJourneyStep(2)}>Continue to choose unit</button>}</div></form></div>
    <div hidden={journeyStep!==1} className="leads-history"><h3>Activity history</h3><p className="leads-caption">Latest 50 recorded changes. Earlier stages cannot be reconstructed where they were not logged.</p>{historyError?<p role="status">Activity history could not be loaded.</p>:history===null?<p>Loading history…</p>:history.length?history.map(h=><div key={h.id}><strong>{h.action==="lead.assigned"?"Enquiry owner changed":h.action==="lead.test_cancelled"?"Test enquiry cancelled":h.afterStage&&h.beforeStage!==h.afterStage?`${h.beforeStage?stageLabels[h.beforeStage]+" → ":""}${stageLabels[h.afterStage]}`:h.action.endsWith("created")?"Enquiry recorded":"Enquiry details updated"}</strong><span>{h.actor} · {formatSouthAfricaDateTime(h.at)}</span></div>):<p className="leads-caption">No recorded changes yet.</p>}</div>
    </section></div>}
    {adding&&data&&<div className="modal-backdrop"><section className="modal-card leads-detail lead-create-dialog" role="dialog" aria-modal="true" aria-labelledby="new-lead-title"><button className="modal-close" disabled={busy} onClick={()=>setAdding(false)} aria-label="Close new enquiry"><X size={18}/></button><p className="eyebrow">STEP 1 OF 4 · CUSTOMER &amp; ENQUIRY</p><h2 id="new-lead-title">Add an enquiry</h2><p className="modal-copy">Choose a customer or create one here, then capture their storage enquiry.</p>{error&&<p className="form-error" role="alert">{error}</p>}<form className="leads-edit-form" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);if(f.has("customerId")&&!f.get("customerId")){setError("Choose an existing customer or select Create new customer.");return;}void act(()=>request("/api/v1/leads",{...Object.fromEntries(f.entries()),submissionId,enquiryLocation:enquiryLocationFromForm(f),marketProfile:{gender:f.get("gender"),storageUse:f.get("storageUse"),discoverySource:f.get("discoverySource")}}),"Enquiry saved. Continue to choose the unit.",2);}}><label>Store<select aria-label="Store" name="facilityId" required value={newFacility} onChange={e=>setNewFacility(e.target.value)}><option value="">Select a store</option>{data.facilities.filter(f=>f.canCreate).map(f=><option value={f.id} key={f.id}>{f.name}</option>)}</select></label><LeadCustomerPicker key={newFacility} facilityId={newFacility}/><div className="leads-form-row"><label>Enquiry source<select aria-label="Enquiry source" name="source" required value={newSource} onChange={e=>setNewSource(e.target.value)}>{LEAD_SOURCES.map(source=><option key={source}>{source}</option>)}</select></label><label>Expected move-in<input name="expectedMoveIn" type="date"/></label></div>{newSource==="Other"&&<label>How did the customer find us?<input name="sourceDetail" required maxLength={200} placeholder="Describe the source / reason"/></label>}<p className="leads-caption">Website enquiries identify advertising and digital channels automatically from UTM tags. Choose the enquiry source here for staff-captured enquiries.</p><div className="leads-form-row"><label>Storage use<select name="storageUse" defaultValue="UNKNOWN"><option value="UNKNOWN">Not recorded</option><option value="PERSONAL">Personal</option><option value="BUSINESS">Business</option><option value="MIXED">Personal and business</option></select></label><label>How did you hear about us?<select name="discoverySource" defaultValue="Unknown">{discoverySources.map(s=><option key={s}>{s}</option>)}</select></label><label>Gender — optional, self-reported<select name="gender" defaultValue="UNKNOWN"><option value="UNKNOWN">Not asked / not recorded</option><option value="FEMALE">Female</option><option value="MALE">Male</option><option value="SELF_DESCRIBED">Self-described</option><option value="PREFER_NOT_TO_SAY">Prefer not to say</option></select></label></div><p className="leads-caption">Ask walk-in customers how they found us and whether storage is personal or business. Gender is voluntary; never infer it from a name, photograph or advertising profile.</p><EnquiryLocationFields/><label>Storage requirements<textarea name="notes" rows={3} maxLength={1800} placeholder="What are they storing, space needed, and next step?"/></label><button className="button button-primary" disabled={busy||saveRefreshRequired}>{busy?"Saving…":"Save enquiry & continue"}</button></form></section></div>}

  </div>;
}
