"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpRight, BarChart3, CalendarClock, ChevronRight, Plus, Search, Users, X } from "lucide-react";
import { EnquiryLocationFields, enquiryLocationFromForm } from "./enquiry-location-fields";
import { enquiryLocationReport, type EnquiryLocationRecord } from "@/lib/enquiry-location";
import { MarketProfileSummary } from "./market-profile-summary";
import { discoverySources, type LeadMarketProfile } from "@/lib/lead-market-profile";
import { LEAD_SOURCES, leadSourceLabel, websiteSourceLabel } from "@/lib/lead-sources";
import { LeadLeaseJourney, type JourneyBooking } from "@/components/lead-lease-journey";
import { MarketingDialog } from "@/components/marketing-dialog";
import { LeadCustomerPicker } from "@/components/lead-customer-picker";
import { ReservationUnitPicker, type ReservationMap } from "@/components/reservation-unit-picker";
import { leadReport, leadStages, stageLabels } from "@/lib/lead-reporting";
import { hasLeadLossReason, leadLossReasons } from "@/lib/lead-loss-reason";
import type { SavedLeadAttribution } from "@/lib/lead-attribution";
import { leadMoveInTiming, leadPriority, priorityLabels } from "@/lib/lead-priority";
import { eligibleMidpointLead, midpointFollowup } from "@/lib/midpoint-lead-followup";
import { MidpointLeadReply } from "./midpoint-lead-reply";
import { formatSouthAfricaDate, formatSouthAfricaDateTime, southAfricaDateKey } from "@/lib/south-africa-time";

type Lead = { enquiryLocation?: EnquiryLocationRecord | null; productLine?: string; businessDetails?: {companyName?:string;registrationNumber?:string;taxNumber?:string;intendedUse?:string}; marketProfile?: LeadMarketProfile | null; id: string; stage: string; lossReason?: string | null; source: string; createdAt: string; originalSubmissionDate?: string | null; updatedAt: string; notes: string | null; expectedMoveIn: string | null; nextActionAt: string | null; assignedToId: string | null; lastStaffReviewAt?: string | null;
  customer: { id: string; firstName: string; lastName: string; companyName: string | null; email: string | null; phone: string | null } | null;
  facility: { id: string; name: string }; desiredUnitType: { name: string } | null; assignedTo: { id: string; name: string } | null;
  attribution: SavedLeadAttribution | null; reservations: JourneyBooking[] };
type Workspace = { leads: Lead[]; count: number; facilities: { id: string; name: string; canCreate: boolean; canManage: boolean; canReserve: boolean; midpointFollowup?: boolean; midpointAiDrafts?: boolean }[]; staff: { id: string; name: string; facilityIds: (string | null)[] }[] };
const name = (lead: Lead) => lead.customer?.companyName || `${lead.customer?.firstName ?? ""} ${lead.customer?.lastName ?? ""}`.trim() || "Unlinked enquiry";
const money = (n: number) => new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR", maximumFractionDigits: 0 }).format(n);
const dateInput = (value: string | null) => value ? new Date(new Date(value).getTime()+2*3600000).toISOString().slice(0,16) : "";
async function request(url: string, body: unknown, method = "POST") { const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); const result = await response.json(); if (!response.ok) throw new Error(result.error?.message || "Could not save. Refresh and try again."); return result; }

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

export function LeadsWorkspace({ initialCustomerId = "", initialLeadId = "", followupsDue = false }: { initialCustomerId?: string; initialLeadId?: string; followupsDue?: boolean }) {
  const [checkedIds,setCheckedIds]=useState<string[]>([]);
  const [confirmingCancel,setConfirmingCancel]=useState<false | "cancel" | "delete">(false);
  function clearBulkSelection(){setCheckedIds([]);setConfirmingCancel(false);}
  const [submissionId,setSubmissionId]=useState("");
  const [newFacility,setNewFacility]=useState(""); const [newSource,setNewSource]=useState("Walk-in"); const [maps,setMaps]=useState<ReservationMap[]>([]);
  const [now,setNow]=useState<Date | null>(null);
  const workspaceUrl = `/api/v1/leads/workspace${followupsDue ? "?view=due" : ""}`;
  const [data, setData] = useState<Workspace | null>(null); const [error,setError]=useState(""); const [notice,setNotice]=useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [showAllFollowups, setShowAllFollowups] = useState(false);
  const [query,setQuery]=useState(""); const [facility,setFacility]=useState(""); const [stage,setStage]=useState("active"); const [period,setPeriod]=useState(initialCustomerId || followupsDue ? "all" : "90");
  const [selected,setSelected]=useState<Lead | null>(null); const [adding,setAdding]=useState(false); const [reserving,setReserving]=useState(false); const [busy,setBusy]=useState(false);
  const [history,setHistory]=useState<{id:string;at:string;actor:string;action:string;beforeStage:string|null;afterStage:string|null}[]|null>(null);
  const [saveRefreshRequired,setSaveRefreshRequired]=useState(false);
  const [journeyStep,setJourneyStep]=useState(1); const [journeyBooking,setJourneyBooking]=useState("");
  const [historyError,setHistoryError]=useState(false);
  useEffect(()=>{let active=true;if(selected)void fetch(`/api/v1/leads/${selected.id}`,{cache:"no-store"}).then(async r=>{if(!r.ok)throw Error();return r.json();}).then(result=>{if(active)setHistory(result.data);}).catch(()=>{if(active)setHistoryError(true);});return()=>{active=false;};},[selected]);
  const [units,setUnits]=useState<{id:string;number:string;monthlyRate:string;facilityId:string}[]>([]);
  const load=useCallback(async()=>{const response=await fetch(workspaceUrl,{cache:"no-store"});if(!response.ok)throw new Error("Could not load leads. Refresh or check your access.");const result=await response.json();setData(result.data);setNow(new Date());return result.data as Workspace;},[workspaceUrl]);
  useEffect(()=>{let active=true;void fetch(workspaceUrl,{cache:"no-store"}).then(async r=>{if(!r.ok)throw Error("Could not load leads. Refresh or check your access.");return r.json();}).then(result=>{if(active){setData(result.data);setNow(new Date());if(initialLeadId){const lead=result.data.leads.find((l: Lead)=>l.id===initialLeadId);if(lead)setSelected(lead);else setError("This enquiry is unavailable or outside your access.");}}}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[initialLeadId,workspaceUrl]);
  const today = now ? Date.parse(southAfricaDateKey(now)) : NaN;
  const priorities = useMemo(() => new Map(
    (data?.leads ?? []).map(lead => [lead.id, leadPriority(lead, today)]),
  ), [data, today]);
  const midpoint = data?.facilities.find(f => f.midpointFollowup && f.canManage);
  const followupQueue = useMemo(() => {
    if (!midpoint || !now) return [];
    return (data?.leads ?? []).flatMap(lead => {
      if (lead.facility.id !== midpoint.id) return [];
      const action = midpointFollowup(lead, now, leadMoveInTiming(lead, today).urgent);
      return action ? [{ lead, action }] : [];
    }).sort((left, right) => left.action.rank - right.action.rank
      || (left.action.dueAt ?? Date.parse(left.lead.originalSubmissionDate || left.lead.createdAt))
      - (right.action.dueAt ?? Date.parse(right.lead.originalSubmissionDate || right.lead.createdAt)));
  }, [midpoint, now, data, today]);
  function openLead(lead: Lead) {
    setSelected(lead);
    setJourneyStep(1);
    setJourneyBooking("");
    setHistory(null);
    setHistoryError(false);
    setReserving(false);
    setError("");
  }
  const filtered=useMemo(()=> (data?.leads ?? []).filter(l=>(!priorityFilter||(priorities.get(l.id)?.band ?? "unscored")===priorityFilter)&&(!initialCustomerId||l.customer?.id===initialCustomerId)&&(!facility||l.facility.id===facility)&&(!stage||(stage==="active"?l.stage!=="LOST":l.stage===stage))&&(period==="all"||new Date(l.createdAt).getTime()>=(now?.getTime()??0)-Number(period)*86400000)&&(!query||[name(l),l.lossReason,l.customer?.email,l.customer?.phone,l.source,l.attribution?.source,...(l.attribution?.method === "whatsapp_ad" ? [l.attribution.adId, "Meta"] : [l.attribution?.advertising?.campaign,l.attribution?.advertising?.content,l.attribution?.advertising?.term,l.attribution?.landingPage,l.attribution?.conversionPage]),l.assignedTo?.name].join(" ").toLowerCase().includes(query.toLowerCase()))),[data,facility,stage,period,query,now,initialCustomerId,priorities,priorityFilter]);
  const shown = filtered.slice(0,100);
  const cancelBlocker = (lead: Lead) => !data?.facilities.find(f=>f.id===lead.facility.id)?.canManage ? "No permission to manage this enquiry" : lead.stage==="LOST"&&lead.source==="Staff training only" ? "Keep this enquiry for shared training balance access" : ["RESERVED","WON"].includes(lead.stage)||lead.reservations.some(r=>lead.stage==="LOST"||["ACTIVE","CONVERTED"].includes(r.status)) ? "Manage its booking through Reservations and Move-in first" : "";
  const eligible = shown.filter(lead=>!cancelBlocker(lead));
  const checked = eligible.filter(lead=>checkedIds.includes(lead.id));
  const deleting = confirmingCancel === "delete";
  const canCancel = checked.length > 0 && checked.every(l=>l.stage!=="LOST");
  const canDelete = checked.length > 0 && checked.every(l=>l.stage==="LOST"&&!l.reservations.length&&l.source!=="Staff training only");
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
  const report=useMemo(()=>leadReport(filtered,now??new Date(0)),[filtered,now]);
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
    <header className="leads-heading page-header"><div><p className="eyebrow">SALES INTELLIGENCE</p><h1>Leads &amp; sales performance</h1><p>Know where enquiries come from. Keep the next step moving.</p></div><div className="form-actions">{data?.facilities.some(f=>f.canReserve)&&<a className="button button-secondary" href="/operations/walk-in">Start walk-in on tablet</a>}<button className="button button-primary" disabled={!data?.facilities.some(f=>f.canCreate)} onClick={()=>{setAdding(true);setSubmissionId(crypto.randomUUID());setError("");}}><Plus size={17}/> Add enquiry</button></div></header>
    {error&&<p className="form-error" role="alert">{error}</p>}{saveRefreshRequired&&<button className="button button-secondary" onClick={()=>window.location.reload()}>Reload saved enquiries</button>}{notice&&<p className="leads-notice" role="status">{notice}</p>}
    {!data ? <section className="panel"><p>{error?"Leads are unavailable. No figures are shown.":"Loading your sales workspace…"}</p></section> : <>
    {followupsDue&&<p className="leads-caption">Open enquiries due today or overdue. Saving a new follow-up date updates this manager reminder automatically. <a href="/leads">Show all enquiries</a></p>}
    {initialCustomerId&&<p className="leads-caption">Showing enquiries linked to this customer. <a href="/leads">Show all customers</a></p>}

    {midpoint && !initialCustomerId && !followupsDue && <section className="panel leads-chart midpoint-followups" aria-labelledby="midpoint-followups-heading">
      <div className="leads-section-title"><h2 id="midpoint-followups-heading">Midpoint follow-up queue</h2>
        <span>{followupQueue.length}<small>to review</small></span>
      </div>
      {followupQueue.length ? <>
        <ul className="leads-source-list midpoint-followup-list">
          {(showAllFollowups ? followupQueue : followupQueue.slice(0, 5)).map(({ lead, action }) => <li key={lead.id}>
            <button type="button" className="leads-name" onClick={() => openLead(lead)}>{name(lead)}</button>
            <span>{action.label}{action.dueAt !== null && <small>{formatSouthAfricaDateTime(new Date(action.dueAt))}</small>}</span>
            <span>{lead.assignedTo?.name || "Unassigned"}</span>
          </li>)}
        </ul>
        {followupQueue.length > 5 && <button type="button" className="text-button"
          onClick={() => setShowAllFollowups(value => !value)}>{showAllFollowups ? "Show first five" : "Show all follow-ups"}</button>}
      </> : <p className="leads-caption">No Midpoint enquiries need follow-up in the loaded worklist.</p>}
    </section>}

    {data.count>data.leads.length&&<p className="leads-caption">Showing the latest {data.leads.length} of {data.count} enquiries. Charts cover this loaded cohort.</p>}
    <section className="leads-kpis" aria-label="Sales summary">{[["Enquiries",report.total,"Saved enquiries in the selected cohort",Users],["Open opportunities",report.open,"Awaiting a sales outcome",BarChart3],["Moved in",report.won,`${report.conversionRate}% of selected enquiries`,ArrowUpRight],["Overdue follow-ups",report.overdue,"Open enquiries past their follow-up time",CalendarClock]].map(([label,value,caption,Icon])=>{const Graphic=Icon as typeof Users;return <article key={String(label)}><div><span>{String(label)}</span><Graphic size={18}/></div><strong>{String(value)}</strong><p>{String(caption)}</p></article>;})}</section>
    <MarketProfileSummary caption="Uses the selected store, date and search filters. Missing responses remain unknown. Website attribution is shown separately below; gender is voluntary and never inferred." groups={[{title:"Storage use",rows:report.storageUses},{title:"How they heard about us",rows:report.discoverySources},{title:"Gender",rows:report.genders}]}/>

    <MarketProfileSummary caption="Optional customer-supplied enquiry origin in the selected store, date and search filters. Values are unverified; missing and historic responses stay unknown. Billing addresses and IP location are not used." groups={[{title:"Enquiry cities / towns",rows:enquiryLocationReport(filtered).cities},{title:"Enquiry provinces / regions",rows:enquiryLocationReport(filtered).provinces},{title:"Enquiry postal codes",rows:enquiryLocationReport(filtered).postalCodes}]}/>
    <div className="leads-charts"><section className="panel leads-chart"><div className="leads-section-title"><div><p className="eyebrow">CURRENT POSITION</p><h2>Sales pipeline</h2></div><span>{money(report.pipelineValue)}<small>monthly rent in active holds</small></span></div><p className="leads-caption">Current stages, not a historical funnel. Select a bar to filter.</p><div className="leads-stage-bars">{report.stages.map(s=><button key={s.stage} onClick={()=>{clearBulkSelection();setStage(stage===s.stage?"":s.stage);}} aria-pressed={stage===s.stage}><span>{s.label}</span><i><b style={{width:`${s.count/maxStage*100}%`}}/></i><strong>{s.count}</strong></button>)}</div></section>
    <section className="panel leads-chart"><p className="eyebrow">ENQUIRY VOLUME</p><h2>Last eight weeks</h2><p className="leads-caption">Saved enquiries by creation week, within your filters.</p><div className="leads-week-bars" role="img" aria-label={report.weeks.map(w=>`${w.label}: ${w.count}`).join(", ")}>{report.weeks.map(w=><div key={w.label}><strong>{w.count}</strong><i style={{height:`${Math.max(2,w.count/maxWeek*130)}px`}}/><span>{w.label.slice(5)}</span></div>)}</div></section></div>
    <div className="leads-charts"><section className="panel leads-chart"><p className="eyebrow">ACQUISITION</p><h2>Tracked origin</h2><p className="leads-caption">Consented website attribution where available. Unknown includes enquiries without a linked journey, including WhatsApp; it does not mean direct traffic.</p>{report.acquisition.length?<div className="leads-source-list">{report.acquisition.map(s=><div key={s.label}><span>{s.label}</span><strong>{s.total}<small>enquiries</small></strong><strong>{s.won}<small>moved in</small></strong><strong>{Math.round(s.won/s.total*100)}%<small>conversion</small></strong></div>)}</div>:<p className="leads-empty">No enquiries in this selection.</p>}</section>
    <section className="panel leads-chart"><p className="eyebrow">WEBSITE JOURNEYS</p><h2>Landing page → enquiry page</h2><p className="leads-caption">{report.attributed} of {report.total} enquiries have consented journey data. Submission is an enquiry or booking, not a completed lease.</p>{report.paths.length?<div className="leads-paths">{report.paths.slice(0,5).map(p=><div key={p.label}><span>{p.label}</span><strong>{p.count}</strong></div>)}</div>:<p className="leads-empty">No journey data yet. Older enquiries and visitors who decline analytics remain unattributed.</p>}</section></div>
    <section className="panel leads-chart"><p className="eyebrow">ENQUIRY RECORDS</p><h2>Recorded enquiry channels</h2><p className="leads-caption">These are recorded enquiry sources; WhatsApp, phone and email do not establish which advert led to an enquiry.</p>{report.channels.length?<div className="leads-source-list">{report.channels.map(s=><div key={s.label}><span>{s.label}</span><strong>{s.total}<small>enquiries</small></strong><strong>{s.won}<small>moved in</small></strong><strong>{Math.round(s.won/s.total*100)}%<small>conversion</small></strong></div>)}</div>:<p className="leads-empty">No enquiries in this selection.</p>}</section>
    <section className="leads-filters" aria-label="Filter leads"><label className="leads-search"><Search size={16}/><input aria-label="Search leads" placeholder="Search customer, contact, source or loss reason" value={query} onChange={e=>{clearBulkSelection();setQuery(e.target.value);}}/></label><label>Store<select aria-label="Filter store" value={facility} onChange={e=>{clearBulkSelection();setFacility(e.target.value);}}><option value="">All accessible stores</option>{data.facilities.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label><label>Created<select aria-label="Filter period" value={period} onChange={e=>{clearBulkSelection();setPeriod(e.target.value);}}><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last year</option><option value="all">All available history</option></select></label><label>Stage<select aria-label="Filter stage" value={stage} onChange={e=>{clearBulkSelection();setStage(e.target.value);}}><option value="active">Hide lost enquiries</option><option value="">All stages (including lost)</option>{leadStages.map(s=><option key={s} value={s}>{stageLabels[s]}</option>)}</select></label>
      <label>Priority<select aria-label="Filter priority" value={priorityFilter} onChange={e=>{clearBulkSelection();setPriorityFilter(e.target.value);}}>
        <option value="">All priorities</option>
        {Object.entries(priorityLabels).map(([band,label])=><option key={band} value={band}>{label}</option>)}
        <option value="unscored">No score</option>
      </select></label>
    </section>
    <section className="panel leads-register"><div className="leads-section-title"><div><p className="eyebrow">YOUR SALES WORKLIST</p><h2>Enquiries <span className="leads-count">{filtered.length}</span></h2></div><button className="text-button" onClick={()=>{clearBulkSelection();setQuery("");setFacility("");setStage("active");setPriorityFilter("");setPeriod(followupsDue?"all":"90");}}>Reset filters</button></div>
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
      </details>{data.facilities.some(f=>f.canManage)&&<div className="leads-bulk-actions" data-active={checked.length>0}><label><input type="checkbox" aria-label="Select all eligible enquiries shown" checked={eligible.length>0&&checked.length===eligible.length} disabled={busy||saveRefreshRequired||!eligible.length} onChange={e=>setCheckedIds(e.target.checked?eligible.map(lead=>lead.id):[])}/> Select all</label><span className="leads-selection-count" role="status">{checked.length} selected</span><div className="leads-selection-actions"><button className="button button-secondary" disabled={busy||saveRefreshRequired||!canCancel} onClick={()=>{setError("");setConfirmingCancel("cancel");}}>Cancel selected tests</button><button className="button button-secondary" disabled={busy||saveRefreshRequired||!canDelete} onClick={()=>{setError("");setConfirmingCancel("delete");}}>Delete selected tests permanently</button>{checked.length>0&&<button className="text-button" disabled={busy} onClick={clearBulkSelection}>Clear selection</button>}</div><p className="leads-caption">Lost enquiries are hidden by default. Filter Stage to Lost to select and permanently delete closed tests with no booking links. Customer records, shared training balances and audit history are kept. Manage booking-linked tests in <a href="/reservations">Reservations</a>.</p></div>}<div className="table-wrap"><table className="data-table"><thead><tr><th>Customer &amp; contact</th><th>Requirement</th><th>Source</th><th>Stage</th><th>Priority score</th><th>Owner / next action</th><th>Created</th><th/></tr></thead><tbody>{shown.map(l=>{
      const priority = priorities.get(l.id);
      return <tr key={l.id} data-priority={priority?.band} data-selected={checked.some(lead=>lead.id===l.id)}><td><div className="leads-customer-cell">{data.facilities.some(f=>f.canManage)&&<label className="leads-row-select" title={cancelBlocker(l)||"Select this test enquiry"}><input type="checkbox" aria-label={`Select enquiry ${name(l)} (${l.id})`} aria-describedby={cancelBlocker(l)?`cancel-blocker-${l.id}`:undefined} checked={checked.some(lead=>lead.id===l.id)} disabled={busy||saveRefreshRequired||!!cancelBlocker(l)} onChange={e=>setCheckedIds(ids=>e.target.checked?[...ids,l.id]:ids.filter(id=>id!==l.id))}/>{cancelBlocker(l)&&<span id={`cancel-blocker-${l.id}`} hidden>{cancelBlocker(l)}</span>}</label>}<button className="leads-name" onClick={() => openLead(l)}>{name(l)}</button><span className="secondary-cell">{l.customer?.email || "No email"}</span><span className="secondary-cell">{l.customer?.phone || "No phone"}</span></div></td><td>{l.facility.name}{l.productLine === "MICRO_WAREHOUSE" && <span className="secondary-cell">Micro Warehousing</span>}<span className="secondary-cell">{l.desiredUnitType?.name || "Requirements in notes"}</span><span className="secondary-cell">{l.expectedMoveIn?`Move-in ${formatSouthAfricaDate(l.expectedMoveIn)}`:"Move-in not set"}</span></td><td>{l.attribution?websiteSourceLabel(l.attribution):leadSourceLabel(l.source)}{l.attribution&&<span className="secondary-cell">Enquiry source: {leadSourceLabel(l.source)}</span>}<span className="secondary-cell">{l.attribution?.method === "whatsapp_ad" ? `Click-to-WhatsApp ad ${l.attribution.adId}` : l.attribution?.advertising?.campaign}</span><span className="secondary-cell">{l.attribution?.method !== "whatsapp_ad" && l.attribution?.advertising?.content}</span><span className="secondary-cell">{l.attribution?.method !== "whatsapp_ad" && (l.attribution?.landingPage || "Landing page unknown")}</span></td><td><span className={`leads-stage leads-stage-${l.stage.toLowerCase()}`}>{stageLabels[l.stage]}</span>{l.stage==="LOST"&&<span className="secondary-cell">{hasLeadLossReason(l.lossReason) ? l.lossReason : "Reason required"}</span>}</td>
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
        <td>{l.assignedTo?.name||"Unassigned"}<span className="secondary-cell">{l.nextActionAt?formatSouthAfricaDateTime(l.nextActionAt):"No follow-up scheduled"}</span></td><td>{formatSouthAfricaDate(l.createdAt)}{l.originalSubmissionDate&&<span className="secondary-cell">Received {formatSouthAfricaDate(l.originalSubmissionDate)}</span>}</td><td><button className="leads-open" aria-label={`Open ${name(l)}`} onClick={() => openLead(l)}><ChevronRight size={18}/></button></td></tr>;
    })}{!filtered.length&&<tr><td colSpan={8} className="empty-cell">No enquiries match these filters.</td></tr>}</tbody></table></div>{filtered.length>100&&<p className="leads-caption">First 100 matching enquiries shown. Narrow your filters to find a customer; charts include all {filtered.length} matches.</p>}</section>
    </>}
    {confirmingCancel&&<MarketingDialog busy={busy} onClose={()=>setConfirmingCancel(false)}><h2 id="marketing-form-title">{deleting?"Permanently delete":"Cancel"} {checked.length} selected test enquiries?</h2><p>{deleting?"These selected test enquiries will be permanently removed from enquiries and their totals. This cannot be undone. Customer records and audit history are kept. No bookings or tenancies will be deleted.":"These enquiries will be marked Lost, hidden from the default worklist and their follow-ups cleared. Customer records and enquiry history are kept. Choose All stages to include them in totals."}</p><ul className="leads-cancel-review">{checked.map(lead=><li key={lead.id}><strong>{name(lead)}</strong><span>{lead.customer?.email||lead.customer?.phone||"No contact details"} · {lead.facility.name} · {formatSouthAfricaDate(lead.createdAt)}</span></li>)}</ul>{error&&<p className="form-error" role="alert">{error}</p>}<div className="form-actions"><button className="button button-secondary" disabled={busy} onClick={()=>setConfirmingCancel(false)}>Keep enquiries</button><button className="button button-primary" disabled={busy||saveRefreshRequired||!checked.length} onClick={()=>void cancelTests()}>{busy?"Saving...":deleting?"Delete permanently":"Confirm cancellation"}</button></div></MarketingDialog>}
    {selected&&<div className="modal-backdrop"><section className="modal-card leads-detail" role="dialog" aria-modal="true" aria-labelledby="lead-detail-title"><button className="modal-close" disabled={busy} onClick={()=>setSelected(null)} aria-label="Close enquiry"><X size={18}/></button><p className="eyebrow">ENQUIRY DETAILS</p><h2 id="lead-detail-title">{name(selected)}</h2><p className="modal-copy">{selected.facility.name} · {formatSouthAfricaDate(selected.createdAt)}</p><div className="leads-contact">{selected.customer?.email&&<a href={`mailto:${selected.customer.email}`}>{selected.customer.email}</a>}{selected.customer?.phone&&<a href={`tel:${selected.customer.phone}`}>{selected.customer.phone}</a>}</div>
    {error&&<p className="form-error" role="alert">{error}</p>}
    <LeadLeaseJourney bookings={selected.reservations} customerId={selected.customer?.id} step={journeyStep} setStep={setJourneyStep} bookingId={journeyBooking} setBookingId={setJourneyBooking} canReserve={Boolean(data?.facilities.find(f=>f.id===selected.facility.id)?.canReserve)} busy={busy||saveRefreshRequired} reserving={reserving} onReserve={()=>void openReserve()}/>
    <div hidden={journeyStep!==1}>
    {selected.facility.id === midpoint?.id && eligibleMidpointLead(selected) && <MidpointLeadReply
      key={selected.id} leadId={selected.id} aiEnabled={Boolean(midpoint.midpointAiDrafts)}/>}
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
