"use client";

import {useRouter} from "next/navigation";
import {useState} from "react";
import type {dashboard} from "@/lib/academy-service";
import {Award,ArrowUpRight,BookOpen,Users,ChevronRight,ChevronDown,Search,ShieldCheck} from "lucide-react";

type Data=Awaited<ReturnType<typeof dashboard>>;
type Sections=Data["mine"];
const titles={operations:"Complete Operations",troubleshooting:"Troubleshooting"};
const date=(v?:string)=>v?new Date(v).toLocaleDateString("en-ZA",{timeZone:"Africa/Johannesburg",day:"numeric",month:"short",year:"numeric"}):"Not started";
const launch=(s:Sections[number],path:string)=>"/api/v1/academy?course="+s.course+path;
const download=(id:string)=>"/api/v1/academy?certificate="+id;
function totals(rows:Sections){
  const sum=(key:"done"|"total"|"correct"|"attempts")=>rows.reduce((total,s)=>total+s[key],0);
  const count=sum("attempts");
  return {percent:Math.floor(1000*sum("done")/sum("total"))/10,awards:rows.filter(s=>s.certificate).length,
    attempts:count,score:count?Math.round(100*sum("correct")/count)+"%":"—",
    last:rows.map(s=>s.updated??"").sort().at(-1)};
}
function breakdown(rows:Sections,personal:boolean){
  return Object.entries(titles).map(([course,title])=>{
    const items=rows.filter(s=>s.course===course);
    const stats=totals(items);
    return <article key={course}>
      <small>{items.length} sections · {stats.percent}% participation</small><h2>{title}</h2>
      <progress value={stats.percent} max={100} aria-label={title}/>
      {items.map((s,i)=><div className="academyRow" key={s.title}>
        <details><summary><b>{String(i+1).padStart(2,"0")}</b> {s.title} <ChevronRight size={13}/></summary>
          <p>{s.correct} correct across {s.attempts} attempts · {date(s.updated)}</p>
          {s.lessons.map(l=><div key={l.path} className="lessonLine">
            {personal?<a href={launch(s,l.path)}>{l.title}</a>:<span>{l.title}</span>}
            <span>{l.done}/{l.total} · {l.correct}/{l.attempts} correct</span>
          </div>)}
          {s.certificate&&<a href={"/operations/academy?verify="+s.certificate}>Verify certificate · {date(s.issued)}</a>}
        </details>
        <span>{s.done}/{s.total}</span>
        {s.certificate?<a className="academyGo" href={download(s.certificate)}><Award size={15}/> PDF</a>:
          personal?<a className="academyGo" href={launch(s,s.next)}>{s.done?"Continue":"Start"}</a>:null}
      </div>)}
    </article>;
  });
}

export function Academy({data,actor,initialTeam}:{initialTeam:boolean;data:Data;actor:string}){
  const router=useRouter();
  const [team,setTeam]=useState(initialTeam);
  const [search,setSearch]=useState("");
  const [filter,setFilter]=useState("All");
  const [opened,setOpened]=useState("");
  const people=data.team.filter(p=>
    (filter==="All" || (filter==="Enrolled")===(p.role!=="No access")) &&
    (p.name+" "+p.stores).toLowerCase().includes(search.trim().toLowerCase()));
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const mine=totals(data.mine);
  const current=data.mine.find(s=>s.updated===mine.last&&!s.certificate)??data.mine.find(s=>!s.certificate);
  const members=data.team.filter(p=>p.role!=="No access");
  const active=members.filter(p=>p.sections.some(s=>s.updated));
  const graduates=members.filter(p=>p.sections.every(s=>s.certificate));
  async function enrol(userId:string,role:string){
    setBusy(true);setError("");
    try{
      const res=await fetch("/api/v1/academy?membership=1",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({actor,userId,role})});
      if(!res.ok) throw new Error();
      router.refresh();
      setBusy(false);
    }catch{setError("Access was not updated. Refresh and check your permissions.");setBusy(false);}
  }
  return <section className="academy">
    <div className="academyTabs"><button aria-pressed={!team} onClick={()=>setTeam(false)}><BookOpen size={16}/> My learning</button>
    {data.manager&&<button aria-pressed={team} onClick={()=>setTeam(true)}><Users size={16}/> Team dashboard</button>}</div>
    <div className="academyHero">
      <div><small>STOR24 / Staff development</small><h1>{team?"Team dashboard":"Training Academy"}</h1>
      <p>{team?"Select an enrolled team member to view sections and certificates.":data.name+" · "+mine.percent+"% complete"}</p>
      {!team&&current&&<a href={launch(current,current.next)}>{mine.last?"Continue":"Start"} · {current.title} <ArrowUpRight size={17}/></a>}
      </div>
      <div className="academyStats">{(team?[[members.length,"Enrolled"],[active.length-graduates.length,"In progress"],[graduates.length,"Finished"]]:
        [[mine.awards+"/13","Certificates"],[mine.attempts,"Attempts"],[mine.score,"Accuracy"]]).map(([value,label])=><div key={label}><strong>{value}</strong>{label}</div>)}</div>
    </div>
    {!team?<><p>Open every Learn step and attempt each Practice exercise and knowledge check. Each activity counts once towards participation. Scores include retries. Expand a section for lesson details and verification.</p>
      <div className="academyGrid">{breakdown(data.mine,true)}</div></>:<>
      <div className="academyRoster">
        <div className="rosterTools">
          <h2>Team members <span aria-live="polite">{people.length}</span></h2>
          {data.owner&&<div className="rosterFilters" role="group" aria-label="Filter by enrolment">
            {["All","Enrolled","No access"].map(label=><button type="button" key={label} aria-pressed={filter===label} onClick={()=>setFilter(label)}>{label}</button>)}
          </div>}
          <label className="rosterFind"><Search size={17} aria-hidden="true"/>
            <input type="search" aria-label="Find staff or store" placeholder="Search staff or store" value={search} onChange={e=>setSearch(e.target.value)}/>
          </label>
        </div>
        {error&&<p role="alert">{error}</p>}
        <div className="rosterLine rosterHead" aria-hidden="true">
          <span>Team member</span><span>Progress</span><span>Practice</span><span>Last active</span><span>Access</span><span/>
        </div>
        {people.map(p=>{
          const stats=totals(p.sections);
          const enrolled=p.role!=="No access";
          const expanded=enrolled&&opened===p.id;
          const initials=p.name.trim().split(/\s+/).filter((_,i,words)=>!i||i===words.length-1).map(word=>word[0]).join("").toUpperCase();
          const identity=<><span aria-hidden="true" className={"rosterAvatar tone"+(p.name.charCodeAt(0)%5)}>{initials}</span>
            <span className="rosterName"><strong>{p.name}{p.id===actor&&<em>You</em>}</strong><span>{p.stores}</span></span></>;
          return <div key={p.id} className="rosterEntry">
            <div className="rosterLine">
              {enrolled?<button className="rosterIdentity" type="button" aria-expanded={expanded}
                aria-label={"View sections and certificates for "+p.name}
                onClick={()=>setOpened(expanded?"":p.id)}>{identity}<ChevronRight className="rosterArrow" size={17}/></button>:
                <div className="rosterIdentity">{identity}</div>}
              <div className="rosterProgress">
                {stats.last?<><div><strong>{stats.percent}%</strong><span><Award size={14} aria-hidden="true"/>{stats.awards}/{p.sections.length}<span className="sr-only"> certificates</span></span></div>
                  <progress value={stats.percent} max={100} aria-label={"Participation for "+p.name}/></>:
                  <span className={enrolled?"rosterBadge waiting":"rosterBadge"}>{enrolled?"Not started":"Not enrolled"}</span>}
              </div>
              <div className="rosterMetric" data-label="Practice" data-empty={!stats.attempts}>
                {stats.attempts?<><strong>{stats.score} correct</strong><span>{stats.attempts} {stats.attempts===1?"attempt":"attempts"}</span></>:<span>—</span>}
              </div>
              <div className="rosterMetric" data-label="Last active" data-empty={!stats.last}>{stats.last?date(stats.last):"—"}</div>
              <div className="rosterAccess">
                {data.owner&&!p.owner?<label><select disabled={busy} aria-label={"Academy access for "+p.name} value={p.role} onChange={e=>enrol(p.id,e.target.value)}>
                  <option>No access</option><option>Learner</option>{(p.canManage||p.role==="Manager")&&<option disabled={!p.canManage}>Manager</option>}
                </select><ChevronDown size={15} aria-hidden="true"/></label>:
                <span>{p.owner&&<ShieldCheck size={15} aria-hidden="true"/>}{p.role}</span>}
              </div>
            </div>
            {expanded&&<div className="academyGrid">{breakdown(p.sections,false)}</div>}
          </div>;
        })}
        {!people.length&&<div className="rosterEmpty">No team members match this view. <button onClick={()=>{setSearch("");setFilter("All");}}>Reset filters</button></div>}
        {data.owner&&<footer>Access applies to both courses. Removing access keeps the employee’s progress.</footer>}
      </div></>}
  </section>;
}
