import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {userRemovalDependencies} from "../../src/lib/staff-user-removal";
import {db} from "../../src/lib/db";
import {roster,changeAccess,saveActivity,certificateRecord,dashboard} from "../../src/lib/academy-service";
import {syllabus,version} from "../../src/lib/academy";

test("Academy enrolment, store boundaries, resumption and one award per section",async()=>{
  assert.equal(process.env.MERCHANDISE_DB_TEST,"isolated-ci");
  assert.ok(["localhost","127.0.0.1"].includes(new URL(process.env.DATABASE_URL!).hostname));
  const org=await db.organisation.create({data:{name:"Academy CI",slug:randomUUID()}});
  const organisationId=org.id;
  try{
    async function person(name:string,store:string|null,permissions:string[]){
      const role=await db.role.create({data:{organisationId,name,permissions}});
      const user=await db.user.create({data:{organisationId,name,email:randomUUID()+"@example.invalid",passwordHash:"invalid",
        roleAssignments:{create:{roleId:role.id,facilityId:store}}}});
      return {userId:user.id,name,organisationId,owner:!store,manager:!store||name==="Manager",enrolled:true,facilities:store?[store]:null};
    }
    const store=await db.facility.create({data:{organisationId,name:"First",code:"one"}});
    const otherStore=await db.facility.create({data:{organisationId,name:"Second",code:"two"}});
    const owner=await person("Organisation owner",null,["*"]);
    const manager=await person("Manager",store.id,["operations.*"]);
    const learner=await person("Learner",store.id,["operations.view"]);
    const other=await person("Other",otherStore.id,["operations.view"]);
    await assert.rejects(changeAccess(learner,{userId:other.userId,role:"Learner"}),/FORBIDDEN/);
    await assert.rejects(changeAccess(owner,{userId:learner.userId,role:"Manager"}),/FORBIDDEN/);
    await changeAccess(owner,{userId:manager.userId,role:"Manager"});
    for(const u of [learner,other]) await changeAccess(owner,{userId:u.userId,role:"Learner"});
    assert.deepEqual((await roster(manager)).map(p=>p.name),["Learner","Manager"]);
    await assert.rejects(roster(learner),/FORBIDDEN/);
    for(const section of [syllabus()[0],syllabus()[9]]){
      const {course,lessons}=section;
      for(const l of lessons){
        const event={course,version,lesson:l.id} as const;
        for(let i=0;i<l.steps;i++){
          const result=await saveActivity(learner,{...event,kind:"step",position:i});
          assert.equal(result.certificate,null);
        }
        if(l.quiz!==undefined)await saveActivity(learner,{...event,kind:"quiz",position:4,choice:"0"});
        for(const [position,choice] of l.tasks.entries()){
          const task={...event,kind:"practice" as const,position,choice};
          if(l===lessons.at(-1)&&position===l.tasks.length-1){
            const current=(await dashboard(learner)).mine.find(s=>s.title===section.title)!;
            assert.equal(current.done,current.total-1);
            assert.equal(current.certificate,null);
            const [a,b]=await Promise.all([saveActivity(learner,task),saveActivity(learner,task)]);
            assert.ok(a.certificate&&a.certificate===b.certificate);
            const id=a.certificate;
            assert.equal(await db.auditEvent.count({where:{organisationId,entityId:id,action:"academy.certificate_issued"}}),1);
            assert.equal((await certificateRecord(manager,id)).recipient,learner.name);
            await assert.rejects(certificateRecord(other,id),/FORBIDDEN/);
          }else await saveActivity(learner,task);
        }
      }
    }
    const dependencies=await db.$transaction(tx=>userRemovalDependencies(tx,learner.userId));
    assert.ok(dependencies.includes("Academy enrolment") && dependencies.includes("Academy progress"));
    await changeAccess(owner,{userId:learner.userId,role:"No access"});
    assert.deepEqual((await roster(manager)).map(p=>p.name),["Manager"]);
    await changeAccess(owner,{userId:learner.userId,role:"Learner"});
    assert.equal((await dashboard(learner)).mine.filter(s=>s.certificate).length,2);
  } finally {
    await db.organisation.delete({where:{id:organisationId}});
    await db.$disconnect();
  }
});
