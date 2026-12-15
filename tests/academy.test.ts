import {test} from "node:test";
import assert from "node:assert/strict";
import {eventSchema,material,record,summary,syllabus,version,type Evidence} from "../src/lib/academy";
import {certificatePdf} from "../src/lib/academy-certificate";
import {PDFDocument} from "pdf-lib";
import {readFileSync} from "node:fs";
import {Script} from "node:vm";

test("both course scripts and all 13 sections use the same learning and practice catalogue",()=>{
  const sections=syllabus();
  assert.equal(sections.length,13);
  const lessons=sections.flatMap(s=>s.lessons);
  assert.equal(lessons.length,115);
  assert.equal(lessons.reduce((n,l)=>n+l.steps,0),492);
  assert.equal(lessons.reduce((n,l)=>n+l.tasks.length,0),460);
  const bridge=readFileSync("private/staff-training/academy.js","utf8");
  for(const course of ["operations","troubleshooting"] as const){
    const source=material(course);
    new Script(source.script);
    new Script(bridge+"\n"+source.script);
    assert.ok(source.before.includes('<button id="print"'));
  }
  for(const section of sections){
    const evidence:Evidence={};
    for(const lesson of section.lessons){
      const base={course:section.course,lesson:lesson.id,version} as const;
      for(let position=0;position<lesson.steps;position++){
        const event=eventSchema.parse({...base,position,kind:"step"});
        record(event,evidence,section);
        record(event,evidence,section);
      }
      if(lesson.quiz!==undefined)record({...base,kind:"quiz",position:4,choice:"0"},evidence,section);
      for(const [position,choice] of lesson.tasks.entries()){
        const stats=summary(section,evidence);
        assert.ok(stats.done<stats.total);
        const path=record(eventSchema.parse({...base,kind:"practice",position,choice}),evidence,section);
        assert.equal(path,stats.next);
      }
    }
    const result=summary(section,evidence);
    assert.equal(result.done,result.total);
    assert.equal(result.next,"");
  }
});
test("incorrect attempts count once for participation and retries preserve accuracy",()=>{
  const section=syllabus()[0],l=section.lessons[0];
  const event={course:section.course,lesson:l.id,version,position:0,kind:"practice"} as const;
  const evidence:Evidence={};
  record({...event,choice:l.tasks[1]},evidence,section);
  assert.equal(summary(section,evidence).done,1);
  record({...event,choice:l.tasks[0]},evidence,section);
  const {done,correct,attempts}=summary(section,evidence);
  assert.deepEqual([done,correct,attempts],[1,1,2]);
  assert.throws(()=>record({...event,choice:"invalid"},evidence,section));
  assert.throws(()=>record({...event,position:100},evidence,section));
  assert.throws(()=>record({...event,kind:"review"},evidence,section));
  assert.throws(()=>eventSchema.parse({...event,issuedAt:new Date()}));
  assert.throws(()=>eventSchema.parse({...event,version:"old"}));
});
test("branded award produces a single landscape PDF",async()=>{
  const bytes=await certificatePdf({id:"example",course:"operations",section:"Getting started",issuedAt:new Date(),recipient:"Example Learner",version});
  const pdf=await PDFDocument.load(bytes);
  assert.equal(pdf.getPageCount(),1);
  assert.equal(pdf.getPage(0).getWidth(),842);
  assert.ok(pdf.getTitle()?.includes("Participation"));
});
