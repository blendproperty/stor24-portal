import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export const version = "2026.12.15";
export const courses = { operations: "Complete Operations", troubleshooting: "Troubleshooting" };
export type Course = keyof typeof courses;
export const eventSchema = z.object({
  version: z.literal(version),
  course: z.enum(["operations","troubleshooting"]),
  lesson: z.string().max(100),
  kind: z.enum(["step","practice","quiz","review"]),
  position: z.number().int().nonnegative(),
  choice: z.string().max(500).optional(),
}).strict();
type Event = z.infer<typeof eventSchema>;
type Lesson = { id:string; title:string; steps:number; tasks:string[]; quiz?:number; options?:number };
export type Section = { course:Course; title:string; lessons:Lesson[] };
export type Evidence = Record<string, { steps:number[]; reviewed?:boolean; quiz?:boolean; exercises:Record<string,boolean>; attempts:number; correct:number }>;

function source(course:Course) {
  const file = course === "operations" ? "STOR24_OPERATIONS_TRAINING.html" : "STOR24_STAFF_TRAINING.html";
  const html=readFileSync(join(process.cwd(),"docs",file),"utf8").replaceAll("\r\n","\n");
  const [before,rest]=html.split("<script>");
  const [script,after]=rest.split("</script>");
  const data=JSON.parse(before.split('type="application/json"')[1].split(">\n").slice(1).join(">\n").split("</script>")[0]);
  const array=(name:string)=>JSON.parse(script.split("const "+name+" = ")[1].split(";\n")[0]);
  const sections:Section[]=[];
  if(course==="operations"){
    const lessons=data.lessons as {id:string;title:string;category:string;steps:{title:string}[]}[];
    for(const title of array("categories") as string[]){
      sections.push({course,title,lessons:lessons.filter(l=>l.category===title).map(l=>({
        id:l.id,title:l.title,steps:l.steps.length,tasks:l.steps.map(s=>s.title)
      }))});
    }
  }else{
    const tasks=array("workflowSteps") as string[][][];
    const lessons=(data as {id:string;title:string;branches:unknown[]}[]).map((l,i)=>({
      id:l.id,title:l.title,steps:5,tasks:tasks[i].map(t=>t[0]),quiz:i%l.branches.length,options:l.branches.length
    }));
    for(const group of array("groups") as {title:string;from:number;to:number}[]){
      sections.push({course,title:group.title,lessons:lessons.slice(group.from,group.to)});
    }
  }
  return {before,after,script,sections};
}
const sources = new Map<Course,ReturnType<typeof source>>();
export function material(course:Course){
  if(!sources.has(course)) sources.set(course,source(course));
  return sources.get(course)!;
}
export function syllabus(){
  return [...material("operations").sections,...material("troubleshooting").sections];
}

export function summary(section:Section, evidence:Evidence){
  let done=0,total=0,attempts=0,correct=0,next="";
  const lessons=section.lessons.map(l=>{
    const entry=evidence[l.id];
    const missing=Array.from({length:l.steps},(_,i)=>i).filter(i=>!entry?.steps.includes(i));
    const unanswered=l.tasks.findIndex((_,i)=>entry?.exercises[i]===undefined);
    const needsQuiz=l.quiz!==undefined && entry?.quiz===undefined;
    const count=l.steps+l.tasks.length+Number(l.quiz!==undefined);
    const credit=l.steps-missing.length+Object.keys(entry?.exercises??{}).length+Number(l.quiz!==undefined && !needsQuiz);
    const path="#/"+l.id+"/";
    if(!next && credit<count) next=path+(missing.length?missing[0]+1:needsQuiz?5:(unanswered+(l.quiz===undefined?1:2))+"/practice");
    total+=count;
    done+=credit;
    attempts+=entry?.attempts??0;
    correct+=entry?.correct??0;
    return {title:l.title,done:credit,total:count,path:path+1,attempts:entry?.attempts??0,correct:entry?.correct??0};
  });
  return {done,total,attempts,correct,next,lessons};
}

export function record(event:Event, evidence:Evidence, section:Section){
  const {lesson,position,kind,choice}=event;
  const l=section.lessons.find(item=>item.id===lesson);
  if(!l || section.course!==event.course || position>=l.steps) throw new Error("INVALID_EVENT");
  const entry=evidence[lesson]??={steps:[],exercises:{},attempts:0,correct:0};
  let index=position+1;
  if(kind==="step"){
    if(!entry.steps.includes(position)) entry.steps.push(position);
  }else if(kind==="review"){
    if(l.quiz!==undefined || entry.steps.length!==l.steps) throw new Error("INVALID_EVENT");
    entry.reviewed=true;
  }else{
    let passed=false;
    if(kind==="quiz"){
      if(!l.options || position!==4 || !choice || !/^[0-9]$/.test(choice) || +choice>=l.options) throw new Error("INVALID_EVENT");
      passed=+choice===l.quiz;
      entry.quiz=entry.quiz||passed;
    }else{
      if(!choice || !l.tasks[position] || !l.tasks.includes(choice)) throw new Error("INVALID_EVENT");
      passed=choice===l.tasks[position];
      entry.exercises[position]=entry.exercises[position]||passed;
      if(l.quiz!==undefined) index++;
    }
    entry.attempts++;
    if(passed) entry.correct++;
  }
  return "#/"+lesson+"/"+index+(kind==="practice"?"/practice":"");
}
