import { marketingWorkspace } from "../../src/lib/marketing-service";
import { cancelTestLeads } from '../../src/lib/bulk-lead-cancel-service';
import test from 'node:test';import assert from 'node:assert/strict';import{randomUUID}from'node:crypto';import{db}from'../../src/lib/db';import{createManualLead}from'../../src/lib/manual-lead-service';import{updateLead,leadsWorkspace}from'../../src/lib/leads-workspace-service';import{releaseLeadBookingStage}from'../../src/lib/lead-booking-stage';import{createPublicLead}from'../../src/lib/public-lead-service';
const enabled=process.env.LEADS_DB_TEST==='isolated-ci';
test("enquiry history pages retain tied dates and exclude inaccessible stores", { skip: !enabled }, async () => {
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL!).hostname));
  const key = randomUUID();
  const org = await db.organisation.create({ data: { name: "Lead history fixture", slug: key } });
  try {
    const [visible, hidden] = await Promise.all([
      db.facility.create({ data: { organisationId: org.id, name: "Visible fixture store", code: key } }),
      db.facility.create({ data: { organisationId: org.id, name: "Hidden fixture store", code: randomUUID() } }),
    ]);
    const createdAt = new Date("2020-01-01T00:00:00Z");
    const history = Array.from({ length: 503 }, (_, index) => ({
      id: `${key}-${String(index).padStart(3, "0")}`, facilityId: visible.id,
      createdAt, source: "Phone", stage: "LOST" as const, lossReason: "Price too high",
    }));
    await db.lead.createMany({ data: [...history, {
      facilityId: hidden.id, createdAt, source: "Excluded", stage: "LOST",
    }] });
    const scope = { organisationId: org.id, userId: key, facilityIds: [visible.id], unrestrictedFacilities: false };
    const first = await leadsWorkspace(scope);
    assert.equal(first.count, 503);
    assert.equal(first.leads.length, 500);
    assert.ok(first.nextCursor);
    const rest = await leadsWorkspace(scope, false, [...first.nextCursor]);
    assert.equal(rest.nextCursor, null);
    assert.deepEqual([...first.leads, ...rest.leads].map(lead => lead.id), history.map(lead => lead.id).reverse());
    assert.ok(rest.leads.every(lead => lead.stage === "LOST" && lead.lossReason === "Price too high"));
    assert.equal((await leadsWorkspace(scope, true)).count, 0);
  } finally {
    await db.lead.deleteMany({ where: { facility: { organisationId: org.id } } });
    await db.facility.deleteMany({ where: { organisationId: org.id } });
    await db.organisation.delete({ where: { id: org.id } });
  }
});

test('lead updates are scoped, concurrent-safe, auditable and cannot fabricate a booking outcome',{skip:!enabled},async()=>{
 assert.ok(["localhost","127.0.0.1"].includes(new URL(process.env.DATABASE_URL!).hostname));
 const key=randomUUID();const org=await db.organisation.create({data:{name:`Leads fixture ${key}`,slug:key}});
 try{const f=await db.facility.create({data:{organisationId:org.id,name:'Fixture store',code:key}});const other=await db.facility.create({data:{organisationId:org.id,name:'Excluded store',code:randomUUID()}});const user=await db.user.create({data:{organisationId:org.id,name:'Fixture owner',email:`${key}@example.invalid`,passwordHash:'not-a-login'}});const role=await db.role.create({data:{organisationId:org.id,name:'Fixture',permissions:['leads.*']}});await db.roleAssignment.create({data:{userId:user.id,roleId:role.id,facilityId:f.id}});const lead=await db.lead.create({data:{facilityId:f.id,source:'Phone'}});await db.lead.create({data:{facilityId:other.id,source:'Hidden'}});const scope={organisationId:org.id,userId:user.id,facilityIds:[f.id],unrestrictedFacilities:false};const input={updatedAt:lead.updatedAt.toISOString(),stage:'CONTACTED' as const,nextActionAt:new Date(Date.now()-86400000).toISOString(),notes:'Fixture follow-up',assignedToId:user.id,expectedMoveIn:'2026-11-01'};
 await db.facility.update({where:{id:f.id},data:{publicSlug:`fixture-${key}`,publicBookingEnabled:true}});
 const attribution={version:1 as const,consent:'granted' as const,landingPage:'/business-storage',conversionPage:'/book',pages:['/business-storage','/contact'],source:'google' as const,medium:'cpc' as const};
 const quote=await createPublicLead({firstName:'Fixture',lastName:'Visitor',email:`visitor-${key}@example.invalid`,phone:'+27000000000',facilitySlug:`fixture-${key}`,attribution,enquiryLocation:{city:"Pretoria",postalCode:"0081"}},'fixture-ip-hash');
 const attributed=(await leadsWorkspace(scope)).leads.find(l=>l.id===quote.id);assert.deepEqual(attributed?.attribution,attribution);assert.equal(attributed?.enquiryLocation?.postalCode,"0081");assert.equal(attributed?.enquiryLocation?.source,"PUBLIC_SELF_REPORTED");assert.equal(await db.reservation.count({where:{leadId:quote.id}}),0);
 await db.auditEvent.create({data:{organisationId:org.id,facilityId:f.id,entityType:"Lead",entityId:lead.id,action:"lead.source.corrected",after:{source:"Google Ads form",originalSubmissionDate:"2026-11-24"}}});
 assert.equal((await leadsWorkspace(scope)).leads.find(row=>row.id===lead.id)?.originalSubmissionDate,"2026-11-24");
 assert.equal((await leadsWorkspace(scope)).leads.length,2);assert.equal((await leadsWorkspace({...scope,facilityIds:[]})).leads.length,0);
 const captureInput={facilityId:f.id,source:"Other" as const,enquiryLocation:{city:"Johannesburg",province:"Gauteng",postalCode:"2001"},sourceDetail:"School newsletter",firstName:"Manual",lastName:"Customer",phone:"+27000000000",submissionId:randomUUID()};
 const captures=await Promise.all([createManualLead(scope,captureInput),createManualLead(scope,captureInput)]);assert.equal(captures[0].id,captures[1].id);
 const captured=await db.lead.findUniqueOrThrow({where:{id:captures[0].id}});assert.equal(captured.notes,"Other source: School newsletter");assert.equal((captured.enquiryLocation as {source:string}).source,"STAFF_RECORDED");assert.equal(await db.customer.count({where:{organisationId:org.id,firstName:"Manual"}}),1);
 const reused=await createManualLead(scope,{facilityId:f.id,source:"Walk-in",customerId:captured.customerId!});assert.equal(reused.customerId,captured.customerId);
 const customerBefore=await db.customer.update({where:{id:captured.customerId!},data:{billingAddress:{city:"Verified billing city",postalCode:"9999"}}});
 const originalPublicCustomer=await db.customer.update({where:{id:attributed!.customer!.id},data:{billingAddress:{city:"Original billing location",postalCode:"1000"}}});
 const publicExisting=await createPublicLead({firstName:"Anonymous",lastName:"Visitor",email:`visitor-${key}@example.invalid`,phone:"+27000000000",facilitySlug:`fixture-${key}`,enquiryLocation:{city:"Cape Town",postalCode:"0001"}},"fixture-ip-hash");
  assert.notEqual((await db.lead.findUniqueOrThrow({where:{id:publicExisting.id}})).customerId,attributed!.customer!.id);
 const publicCustomer=await db.customer.findUniqueOrThrow({where:{id:attributed!.customer!.id}});
 assert.deepEqual(publicCustomer.billingAddress,originalPublicCustomer.billingAddress);
  assert.deepEqual(publicCustomer,originalPublicCustomer);
 const amendment={updatedAt:captured.updatedAt.toISOString(),stage:captured.stage,nextActionAt:null,assignedToId:user.id,notes:captured.notes||"",enquiryLocation:{city:"Durban",postalCode:"0400"}};
 await assert.rejects(updateLead({...scope,facilityIds:[other.id]},captured.id,amendment),/NOT_FOUND/);
 await updateLead(scope,captured.id,amendment);
 const relocated=await db.lead.findUniqueOrThrow({where:{id:captured.id}});
 assert.equal((relocated.enquiryLocation as {postalCode:string}).postalCode,"0400");
 assert.deepEqual((await db.customer.findUniqueOrThrow({where:{id:captured.customerId!}})).billingAddress,customerBefore.billingAddress);
 await assert.rejects(updateLead(scope,captured.id,{...amendment,enquiryLocation:{city:"Stale overwrite"}}),/CONFLICT/);
 const locationConstraint=`location_audit_${key.replaceAll('-','')}`;
 await db.$executeRawUnsafe(`ALTER TABLE "AuditEvent" ADD CONSTRAINT "${locationConstraint}" CHECK ("entityId" <> '${captured.id}' OR "action" <> 'lead.updated') NOT VALID`);
 try{await assert.rejects(updateLead(scope,captured.id,{...amendment,updatedAt:relocated.updatedAt.toISOString(),enquiryLocation:{city:"Must roll back"}}));assert.deepEqual((await db.lead.findUniqueOrThrow({where:{id:captured.id}})).enquiryLocation,relocated.enquiryLocation);}finally{await db.$executeRawUnsafe(`ALTER TABLE "AuditEvent" DROP CONSTRAINT "${locationConstraint}"`);}
 await updateLead(scope,captured.id,{...amendment,updatedAt:relocated.updatedAt.toISOString(),enquiryLocation:{}});
 assert.equal((await db.lead.findUniqueOrThrow({where:{id:captured.id}})).enquiryLocation,null);
 await assert.rejects(createManualLead({...scope,facilityIds:[other.id]}, {facilityId:other.id,source:"Walk-in",customerId:captured.customerId!}),/FORBIDDEN/);
 await assert.rejects(createManualLead(scope,{...captureInput,phone:"+27000000001"}),/CONFLICT/);
 const newContact={...captureInput,firstName:"Rollback",submissionId:randomUUID()};const leadConstraint=`capture_audit_${key.replaceAll('-','')}`;
 await db.$executeRawUnsafe(`ALTER TABLE "AuditEvent" ADD CONSTRAINT "${leadConstraint}" CHECK ("action" <> 'lead.capture.saved' OR "entityId" <> '${newContact.submissionId}') NOT VALID`);
 try{await assert.rejects(createManualLead(scope,newContact));assert.equal(await db.customer.count({where:{organisationId:org.id,firstName:"Rollback"}}),0);}finally{await db.$executeRawUnsafe(`ALTER TABLE "AuditEvent" DROP CONSTRAINT "${leadConstraint}"`);}

 await assert.rejects(updateLead({...scope,facilityIds:[other.id]},lead.id,input),/NOT_FOUND/);
 await assert.rejects(updateLead(scope,lead.id,{...input,stage:'WON'}),/LEAD_BOOKING_STAGE/);await assert.rejects(updateLead(scope,lead.id,{...input,stage:'RESERVED'}),/LEAD_BOOKING_STAGE/);
 const results=await Promise.allSettled([updateLead(scope,lead.id,input),updateLead(scope,lead.id,{...input,stage:'QUALIFIED'})]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected').length,1);
 const saved=await db.lead.findUniqueOrThrow({where:{id:lead.id}});assert.equal(saved.nextActionAt?.toISOString(),input.nextActionAt);assert.equal(saved.expectedMoveIn?.toISOString(),'2026-11-01T00:00:00.000Z');assert.ok((await leadsWorkspace(scope,true)).leads.some(l=>l.id===lead.id));assert.equal(saved.assignedToId,user.id);const audit=await db.auditEvent.findFirstOrThrow({where:{entityId:lead.id,action:'lead.updated'}});assert.equal(audit.actorId,user.id);assert.equal((audit.before as {stage:string}).stage,'NEW');assert.equal((audit.after as {stage:string}).stage,saved.stage);assert.equal(await db.auditEvent.count({where:{entityId:lead.id,action:'lead.updated'}}),1);
 await assert.rejects(updateLead(scope,lead.id,input),/CONFLICT/);
 await db.lead.update({where:{id:lead.id},data:{stage:'RESERVED'}});
 await db.$transaction(tx=>releaseLeadBookingStage(tx,{leadId:lead.id,facilityId:f.id,organisationId:org.id,actorId:user.id,reservationId:'fixture-ended-hold'}));
 const released=await db.lead.findUniqueOrThrow({where:{id:lead.id}});assert.equal(released.stage,'QUOTED');assert.equal(await db.auditEvent.count({where:{entityId:lead.id,action:'lead.stage_changed'}}),1);
 const constraint=`leads_audit_${key.replaceAll('-','')}`;await db.$executeRawUnsafe(`ALTER TABLE "AuditEvent" ADD CONSTRAINT "${constraint}" CHECK ("entityId" <> '${lead.id}' OR "action" <> 'lead.updated') NOT VALID`);
 try{await assert.rejects(updateLead(scope,lead.id,{...input,updatedAt:released.updatedAt.toISOString(),notes:'Must roll back'}));assert.equal((await db.lead.findUniqueOrThrow({where:{id:lead.id}})).notes,released.notes);}finally{await db.$executeRawUnsafe(`ALTER TABLE "AuditEvent" DROP CONSTRAINT "${constraint}"`);}
 const currentLead=await db.lead.findUniqueOrThrow({where:{id:lead.id}});
 await updateLead(scope,lead.id,{...input,updatedAt:currentLead.updatedAt.toISOString(),stage:'QUOTED',nextActionAt:null,expectedMoveIn:null});
 const cleared=await db.lead.findUniqueOrThrow({where:{id:lead.id}});assert.equal(cleared.expectedMoveIn,null);assert.equal(cleared.nextActionAt,null);assert.ok(!(await leadsWorkspace(scope,true)).leads.some(l=>l.id===lead.id));
 await assert.rejects(updateLead(scope,lead.id,{...input,updatedAt:cleared.updatedAt.toISOString(),stage:'LOST'}),/LEAD_LOSS_REASON_REQUIRED/);
 await updateLead(scope,lead.id,{...input,updatedAt:cleared.updatedAt.toISOString(),stage:'LOST',lossReason:'Price too high'});const lost=await db.lead.findUniqueOrThrow({where:{id:lead.id}});assert.equal(lost.lossReason,'Price too high');assert.equal(((await db.auditEvent.findFirstOrThrow({where:{entityId:lead.id,action:'lead.updated'},orderBy:{occurredAt:'desc'}})).after as {lossReason:string}).lossReason,'Price too high');assert.equal((await leadsWorkspace(scope)).leads.find(l=>l.id===lead.id)?.lossReason,'Price too high');assert.ok(!(await leadsWorkspace(scope,true)).leads.some(l=>l.id===lead.id));
 const reviseLost = {...input, updatedAt:lost.updatedAt.toISOString(), stage:'LOST' as const};
 for (const lossReason of [null, '   ', 'Other: ', 'Reason not recorded']) {
   await assert.rejects(updateLead(scope,lead.id,{...reviseLost,lossReason}),/LEAD_LOSS_REASON_REQUIRED/);
 }
 await updateLead(scope,lead.id,{...reviseLost,lossReason:'Other: Storage request was withdrawn'});
 assert.equal((await db.lead.findUniqueOrThrow({where:{id:lead.id}})).lossReason,'Other: Storage request was withdrawn');
 const historical = await db.lead.create({data:{facilityId:f.id,stage:'LOST',source:'Phone'}});
 await assert.rejects(updateLead(scope,historical.id,{...reviseLost,updatedAt:historical.updatedAt.toISOString()}),/LEAD_LOSS_REASON_REQUIRED/);
 // Bulk cancellation is scoped, versioned and atomic, and preserves customers and notes.
 const a=await db.lead.create({data:{facilityId:f.id,source:'Synthetic test A',notes:'Keep requirements',nextActionAt:new Date()}});
 const b=await db.lead.create({data:{facilityId:f.id,source:'Synthetic test B'}});
 const untouched=await db.lead.create({data:{facilityId:f.id,source:'Legitimate fixture control'}});
 const selection={confirmed:true as const,leads:[a,b].map(l=>({id:l.id,updatedAt:l.updatedAt.toISOString()}))};
 await assert.rejects(cancelTestLeads({...scope,facilityIds:[]},selection),/NOT_FOUND/);
 await assert.rejects(cancelTestLeads(scope,{...selection,leads:[selection.leads[0],{id:'missing',updatedAt:b.updatedAt.toISOString()}]}),/NOT_FOUND/);
 await assert.rejects(cancelTestLeads(scope,{...selection,leads:[selection.leads[0],{id:b.id,updatedAt:'2000-01-01T00:00:00.000Z'}]}),/CONFLICT/);
 assert.equal((await db.lead.findUniqueOrThrow({where:{id:a.id}})).stage,'NEW');
 const unitType=await db.unitType.create({data:{facilityId:f.id,name:'Bulk cancellation fixture',features:[]}});
 const unit=await db.unit.create({data:{facilityId:f.id,unitTypeId:unitType.id,number:'Bulk fixture',monthlyRate:100,status:'RESERVED'}});
 const hold=await db.reservation.create({data:{facilityId:f.id,customerId:captured.customerId!,leadId:b.id,unitId:unit.id,quotedRate:100,journey:'VIEWING'}});
 await assert.rejects(cancelTestLeads(scope,selection),/LEAD_BOOKING_STAGE/);
 assert.equal((await db.lead.findUniqueOrThrow({where:{id:a.id}})).stage,'NEW');
 await db.reservation.update({where:{id:hold.id},data:{status:'CONVERTED'}});
 await assert.rejects(cancelTestLeads(scope,selection),/LEAD_BOOKING_STAGE/);
 await db.reservation.delete({where:{id:hold.id}});
 await db.unit.delete({where:{id:unit.id}});await db.unitType.delete({where:{id:unitType.id}});
 const bulkConstraint=`bulk_audit_${key.replaceAll('-','')}`;
 await db.$executeRawUnsafe(`ALTER TABLE "AuditEvent" ADD CONSTRAINT "${bulkConstraint}" CHECK ("entityId" <> '${b.id}' OR "action" <> 'lead.test_cancelled') NOT VALID`);
 try{await assert.rejects(cancelTestLeads(scope,selection));for(const l of [a,b])assert.equal((await db.lead.findUniqueOrThrow({where:{id:l.id}})).stage,'NEW');assert.equal(await db.auditEvent.count({where:{entityId:{in:[a.id,b.id]},action:'lead.test_cancelled'}}),0);}finally{await db.$executeRawUnsafe(`ALTER TABLE "AuditEvent" DROP CONSTRAINT "${bulkConstraint}"`);}
 const cancellations=await Promise.allSettled([cancelTestLeads(scope,selection),cancelTestLeads(scope,{...selection,leads:[...selection.leads].reverse()})]);
 assert.equal(cancellations.filter(r=>r.status==='fulfilled').length,1);assert.equal(cancellations.filter(r=>r.status==='rejected').length,1);
 for(const l of [a,b]){const savedTest=await db.lead.findUniqueOrThrow({where:{id:l.id}});assert.equal(savedTest.stage,'LOST');assert.equal(savedTest.lossReason,'Test enquiry');assert.equal(savedTest.nextActionAt,null);assert.equal(savedTest.notes,l.notes);assert.equal(savedTest.customerId,l.customerId);const receipt=await db.auditEvent.findFirstOrThrow({where:{entityId:l.id,action:'lead.test_cancelled'}});assert.equal(receipt.actorId,user.id);assert.equal((receipt.after as {reason:string}).reason,'TEST_ENQUIRY');}
 assert.equal(await db.auditEvent.count({where:{entityId:{in:[a.id,b.id]},action:'lead.test_cancelled'}}),2);
 assert.equal((await db.lead.findUniqueOrThrow({where:{id:untouched.id}})).stage,'NEW');
 await assert.rejects(cancelTestLeads(scope,selection),/CONFLICT/);

 const duplicate=await db.lead.create({data:{facilityId:f.id,stage:'LOST',source:'Phone',lossReason:'Duplicate enquiry: retained original'}});
 const marketing=await marketingWorkspace(scope);
 assert.equal(marketing.count,marketing.leads.length);
 assert.ok(marketing.leads.some(row=>row.id===historical.id));
 assert.ok(marketing.leads.some(row=>row.id===lead.id));
 for (const excluded of [a,b,duplicate]) assert.ok(!marketing.leads.some(row=>row.id===excluded.id));
 await db.lead.update({where:{id:b.id},data:{lossReason:'Test'}});
 const deletion={confirmed:true as const,operation:"delete" as const,leads:await Promise.all([a,b].map(async l=>{const row=await db.lead.findUniqueOrThrow({where:{id:l.id}});return{id:row.id,updatedAt:row.updatedAt.toISOString()};}))};
 await assert.rejects(cancelTestLeads({...scope,facilityIds:[]},deletion),/NOT_FOUND/);
 await assert.rejects(cancelTestLeads(scope,{...deletion,leads:[{id:untouched.id,updatedAt:untouched.updatedAt.toISOString()}]}),/CONFLICT/);
 await assert.rejects(cancelTestLeads(scope,{...deletion,leads:[deletion.leads[0],{...deletion.leads[1],updatedAt:'2000-01-01T00:00:00.000Z'}]}),/CONFLICT/);
 await assert.rejects(cancelTestLeads(scope,{...deletion,leads:[{id:duplicate.id,updatedAt:duplicate.updatedAt.toISOString()}]}),/NOT_TEST_LEAD/);
 const deleteType=await db.unitType.create({data:{facilityId:f.id,name:'Deletion fixture',features:[]}});
 const deleteUnit=await db.unit.create({data:{facilityId:f.id,unitTypeId:deleteType.id,number:'Deletion fixture',monthlyRate:100}});
 const ended=await db.reservation.create({data:{facilityId:f.id,customerId:captured.customerId!,leadId:b.id,unitId:deleteUnit.id,quotedRate:100,status:'ACTIVE'}});
 await assert.rejects(cancelTestLeads(scope,deletion),/LEAD_BOOKING_STAGE/);
 assert.equal(await db.lead.count({where:{id:{in:[a.id,b.id]}}}),2);
 for (const status of ['CONVERTED', 'CANCELLED'] as const) {
   await db.reservation.update({where:{id:ended.id},data:{status}});
   if (status === 'CONVERTED') await assert.rejects(cancelTestLeads(scope,deletion),/LEAD_BOOKING_STAGE/);
 }
 const expired=await db.reservation.create({data:{facilityId:f.id,customerId:captured.customerId!,leadId:b.id,unitId:deleteUnit.id,quotedRate:100,status:'EXPIRED'}});
 const deleteConstraint=`delete_audit_${key.replaceAll('-','')}`;
 await db.$executeRawUnsafe(`ALTER TABLE "AuditEvent" ADD CONSTRAINT "${deleteConstraint}" CHECK ("entityId" <> '${b.id}' OR "action" <> 'lead.test_deleted') NOT VALID`);
 try{await assert.rejects(cancelTestLeads(scope,deletion));assert.equal(await db.lead.count({where:{id:{in:[a.id,b.id]}}}),2);assert.equal(await db.auditEvent.count({where:{entityId:{in:[a.id,b.id]},action:'lead.test_deleted'}}),0);}finally{await db.$executeRawUnsafe(`ALTER TABLE "AuditEvent" DROP CONSTRAINT "${deleteConstraint}"`);}
 assert.equal((await db.reservation.findUniqueOrThrow({where:{id:ended.id}})).leadId,b.id);
 const training=await db.lead.create({data:{facilityId:f.id,stage:'LOST',source:'Staff training only'}});
 await assert.rejects(cancelTestLeads(scope,{confirmed:true,operation:'delete',leads:[{id:training.id,updatedAt:training.updatedAt.toISOString()}]}),/TRAINING_LEAD/);
 const customerCount=await db.customer.count({where:{organisationId:org.id}});
 const deletes=await Promise.allSettled([cancelTestLeads(scope,deletion),cancelTestLeads(scope,{...deletion,leads:[...deletion.leads].reverse()})]);
 assert.equal(deletes.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(await db.lead.count({where:{id:{in:[a.id,b.id]}}}),0);
 assert.equal(await db.auditEvent.count({where:{entityId:{in:[a.id,b.id]},action:'lead.test_deleted',actorId:user.id}}),2);
 assert.equal(await db.auditEvent.count({where:{entityId:{in:[a.id,b.id]},action:'lead.test_cancelled'}}),2);
 assert.equal(await db.customer.count({where:{organisationId:org.id}}),customerCount);
 const retained=await db.reservation.findMany({where:{id:{in:[ended.id,expired.id]}}});
 assert.deepEqual(retained.map(row=>[row.status,row.leadId]).sort(),[['CANCELLED',null],['EXPIRED',null]]);
 const receipt=await db.auditEvent.findFirstOrThrow({where:{entityId:b.id,action:'lead.test_deleted'}});
 assert.deepEqual((receipt.after as {detachedReservationIds:string[]}).detachedReservationIds.sort(),[ended.id,expired.id].sort());
 await db.reservation.deleteMany({where:{id:{in:[ended.id,expired.id]}}});
 await db.unit.delete({where:{id:deleteUnit.id}});await db.unitType.delete({where:{id:deleteType.id}});
 assert.equal((await db.lead.findUniqueOrThrow({where:{id:untouched.id}})).stage,'NEW');
 assert.equal(await db.task.count({where:{organisationId:org.id}}),0,'Manager reminders read saved lead dates, without duplicate tasks');
 }finally{await db.roleAssignment.deleteMany({where:{user:{organisationId:org.id}}});await db.lead.deleteMany({where:{facility:{organisationId:org.id}}});await db.auditEvent.deleteMany({where:{organisationId:org.id}});await db.user.deleteMany({where:{organisationId:org.id}});await db.organisation.delete({where:{id:org.id}});await db.$disconnect();}
});
