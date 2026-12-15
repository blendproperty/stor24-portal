import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-guards";
import { currentRoleAccess } from "@/lib/current-role-access";
import { eventSchema, material, record, summary, syllabus, version, type Evidence } from "./academy";
import { randomUUID } from "node:crypto";
import { z } from "zod";

export async function academyAccess(allowUnenrolled=false){
  const {user,organisationId}=await requirePermission("operations.view");
  const roles=user.roleAssignments.filter(a=>a.role.organisationId===organisationId && (!a.facilityId || a.facility?.organisationId===organisationId));
  const {owner,allowed}=currentRoleAccess(roles,"operations.view");
  if(!allowed) throw new Error("FORBIDDEN");
  const member=await db.academyMember.findUnique({where:{organisationId_userId:{organisationId,userId:user.id}}});
  if(!owner && !member && !allowUnenrolled) throw new Error("FORBIDDEN");
  const scope=currentRoleAccess(roles,"operations.manage");
  return {organisationId,userId:user.id,name:user.name,owner,enrolled:owner||!!member,
    manager:owner||!!member?.manager && scope.allowed,facilities:scope.allowedFacilityIds};
}
type Access=Awaited<ReturnType<typeof academyAccess>>;
export async function roster(access:Access){
  if(!access.manager) throw new Error("FORBIDDEN");
  const {organisationId,facilities,owner}=access;
  const users=await db.user.findMany({
    where:{organisationId,active:true,passwordHash:{not:null},...(owner?{}:{academyMembers:{some:{organisationId}}})},
    select:{id:true,name:true,academyMembers:{where:{organisationId},select:{manager:true}},
      roleAssignments:{where:{role:{organisationId}},select:{facilityId:true,facility:{select:{name:true,organisationId:true}},role:{select:{name:true,permissions:true}}}}},
    orderBy:{name:"asc"}
  });
  return users.flatMap(u=>{
    const assignments=u.roleAssignments.filter(a=>!a.facilityId || a.facility?.organisationId===organisationId);
    const learner=currentRoleAccess(assignments,"operations.view");
    if(!learner.allowed || (!owner && learner.owner)) return [];
    const visible=assignments.filter(a=>facilities===null || a.facilityId && facilities.includes(a.facilityId));
    if(!currentRoleAccess(visible,"operations.view").allowed) return [];
    const member=u.academyMembers[0];
    return [{id:u.id,name:u.name,stores:[...new Set(visible.map(a=>a.facility?.name??"All stores"))].join(", "),
      owner:learner.owner,role:learner.owner?"Owner":member?.manager?"Manager":member?"Learner":"No access",
      canManage:currentRoleAccess(assignments,"operations.manage").allowed}];
  });
}

export const changeSchema=z.object({userId:z.string().min(1).max(128),role:z.enum(["Learner","Manager","No access"])}).strict();
export async function changeAccess(access:Access, input:z.infer<typeof changeSchema>){
  if(!access.owner) throw new Error("FORBIDDEN");
  const {userId,role}=input;
  const target=(await roster(access)).find(u=>u.id===userId);
  if(!target || target.owner || role==="Manager"&&!target.canManage) throw new Error("FORBIDDEN");
  const key={organisationId:access.organisationId,userId};
  const manager=role==="Manager";
  await db.$transaction(async tx=>{
    if(role==="No access") await tx.academyMember.deleteMany({where:key});
    else await tx.academyMember.upsert({where:{organisationId_userId:key},create:{...key,manager},update:{manager}});
    await tx.auditEvent.create({data:{organisationId:key.organisationId,actorId:access.userId,
      action:"academy.membership_changed",entityType:"AcademyMember",entityId:userId,before:{role:target.role},after:{role}}});
  });
}

export async function saveActivity(access:Access,event:z.infer<typeof eventSchema>){
  const {userId,organisationId,name}=access;
  const {course,lesson}=event;
  const section=material(course).sections.find(s=>s.lessons.some(l=>l.id===lesson));
  if(!section) throw new Error("INVALID_EVENT");
  const key={organisationId,userId,course,version,section:section.title};
  return db.$transaction(async tx=>{
    // Serialize simultaneous tabs on this learner's section before merging their evidence.
    const [row]=await tx.$queryRaw<{id:string;evidence:Evidence;issuedAt:Date|null}[]>`
      INSERT INTO "AcademyProgress" ("id","organisationId","userId","course","version","section","lastPath","updatedAt")
      VALUES (${randomUUID()},${organisationId},${userId},${course},${version},${key.section},'',NOW())
      ON CONFLICT ("organisationId","userId","version","course","section")
      DO UPDATE SET "updatedAt"=NOW() RETURNING "id","evidence","issuedAt"`;
    const lastPath=record(event,row.evidence,section);
    const {done,total}=summary(section,row.evidence);
    const issue=!row.issuedAt && done===total;
    await tx.academyProgress.update({where:{id:row.id},data:{lastPath,evidence:row.evidence,
      ...(issue?{issuedAt:new Date(),recipient:name}:{})}});
    if(issue) await tx.auditEvent.create({data:{organisationId,actorId:userId,entityType:"AcademyProgress",entityId:row.id,
      action:"academy.certificate_issued",after:{course,section:key.section,version}}});
    return {done,total,certificate:done===total?row.id:null};
  });
}

export async function dashboard(access:Access){
  const {organisationId,userId}=access;
  const staff=access.manager?await roster(access):[];
  const rows=await db.academyProgress.findMany({where:{organisationId,version,userId:{in:[userId,...staff.map(s=>s.id)]}},orderBy:{updatedAt:"desc"}});
  function progress(id:string){
    const records=rows.filter(row=>row.userId===id);
    return syllabus().map(section=>{
      const row=records.find(r=>r.course===section.course && r.section===section.title);
      const stats=summary(section,(row?.evidence??{}) as Evidence);
      return {...stats,title:section.title,course:section.course,certificate:row?.issuedAt?row.id:null,
        issued:row?.issuedAt?.toISOString(),updated:row?.updatedAt.toISOString(),last:row?.lastPath};
    });
  }
  return {name:access.name,owner:access.owner,manager:access.manager,mine:progress(userId),
    team:staff.map(person=>({...person,sections:progress(person.id)}))};
}

export async function certificateRecord(access:Access,id:string){
  const row=await db.academyProgress.findFirst({where:{id,organisationId:access.organisationId,issuedAt:{not:null}}});
  if(!row?.issuedAt || !row.recipient || (row.userId!==access.userId &&
    (!access.manager || !(await roster(access)).some(person=>person.id===row.userId)))) throw new Error("FORBIDDEN");
  return {...row,issuedAt:row.issuedAt,recipient:row.recipient};
}
