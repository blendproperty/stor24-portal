import { processLeadAssignmentNotices } from '../../src/lib/lead-assignment';
import { assignLead } from '../../src/lib/leads-workspace-service';
import { createManualLead } from '../../src/lib/manual-lead-service';
import type { EmailMessage } from '../../src/lib/email';
import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {db} from '../../src/lib/db';import {defaultLeadSla} from '../../src/lib/lead-sla-policy';import {leadSlaView,saveLeadSla,processLeadSla} from '../../src/lib/lead-sla-service';
test('isolated SLA worker respects disabled policy, scope, response evidence and durable send claims',async()=>{assert.equal(process.env.MERCHANDISE_DB_TEST,'isolated-ci');assert.equal(new URL(process.env.DATABASE_URL!).hostname,'localhost');const key=randomUUID(),org=await db.organisation.create({data:{name:'SLA CI',slug:key}});try{const f=await db.facility.create({data:{organisationId:org.id,code:key,name:'CI store'}}),user=await db.user.create({data:{organisationId:org.id,name:'CI owner',email:key+'@example.invalid'}});const backlog=await db.lead.create({data:{facilityId:f.id,source:'Walk-in',createdAt:new Date('2025-12-01T00:00:00Z')}});const lead=await db.lead.create({data:{facilityId:f.id,source:'Walk-in',createdAt:new Date('2026-01-01T00:00:00Z')}});await assert.rejects(leadSlaView('another-org',f.id),/FORBIDDEN/);let sends=0;const send=async()=>{sends++;};await processLeadSla(org.id,send);assert.equal(sends,0);const responded=await db.lead.create({data:{facilityId:f.id,source:'Walk-in',createdAt:new Date('2026-01-03T06:00:00Z')}});await db.auditEvent.create({data:{organisationId:org.id,facilityId:f.id,actorId:user.id,action:'lead.updated',entityType:'Lead',entityId:responded.id,occurredAt:new Date('2026-01-03T10:00:00Z'),after:{stage:'CONTACTED',notes:'Fixture note must not be loaded into SLA response rows'}}});const view=await saveLeadSla(org.id,user.id,f.id,{...defaultLeadSla,enabled:true,recipients:[{name:'CI escalation',email:'test@example.invalid'}]},null,new Date('2026-01-01T00:00:00Z'));await assert.rejects(saveLeadSla(org.id,user.id,f.id,defaultLeadSla,null),/CONFLICT/);await Promise.all([processLeadSla(org.id,send),processLeadSla(org.id,send)]);assert.equal(sends,1);assert.equal((await leadSlaView(org.id,f.id)).rows.find(r=>r.id===lead.id)?.escalation,'SENT');await processLeadSla(org.id,send);assert.equal(sends,1);const failed=await db.lead.create({data:{facilityId:f.id,source:'Walk-in',createdAt:new Date('2026-01-02T00:00:00Z')}});await processLeadSla(org.id,async()=>{throw Error('ambiguous fixture');});assert.equal((await leadSlaView(org.id,f.id)).rows.find(r=>r.id===failed.id)?.escalation,'REVIEW_REQUIRED');await processLeadSla(org.id,send);assert.equal(sends,1);assert.equal(await db.payment.count({where:{account:{customer:{organisationId:org.id}}}}),0);assert.ok(view.revision);assert.equal((await leadSlaView(org.id,f.id)).rows.find(r=>r.id===backlog.id)?.escalation,'NOT_SENT');const responseRow=view.rows.find(r=>r.id===responded.id);assert.equal(responseRow?.firstResponseAt,'2026-01-03T10:00:00.000Z');assert.equal(responseRow?.overdue,false);}finally{await db.organisation.delete({where:{id:org.id}});await db.$disconnect();}});


test('new enquiries email the default owner and overdue enquiries transfer once to the escalation owner', async () => {
  assert.equal(process.env.MERCHANDISE_DB_TEST, 'isolated-ci');
  assert.equal(new URL(process.env.DATABASE_URL!).hostname, 'localhost');
  const key = randomUUID();
  const org = await db.organisation.create({ data: { name: 'Lead routing fixture', slug: key } });
  try {
    const facility = await db.facility.create({ data: { organisationId: org.id, code: key, name: 'Fixture store' } });
    const [creator, primary, escalation] = await Promise.all(['creator', 'primary', 'escalate'].map(name =>
      db.user.create({ data: { organisationId: org.id, name, email: `${name}-${key}@example.invalid` } })));
    const role = await db.role.create({ data: { organisationId: org.id, name: 'Sales', permissions: ['leads.*'] } });
    await db.roleAssignment.createMany({ data: [primary, escalation].map(user =>
      ({ userId: user.id, roleId: role.id, facilityId: facility.id })) });
    const scope = { organisationId: org.id, userId: creator.id, facilityIds: [facility.id], unrestrictedFacilities: false };
    const policy = {
      ...defaultLeadSla, enabled: true, defaultOwnerEmail: primary.email, escalationOwnerEmail: escalation.email,
      recipients: [{ name: escalation.name, email: escalation.email }],
    };
    await assert.rejects(saveLeadSla(org.id, creator.id, facility.id, { ...policy, defaultOwnerEmail: creator.email }, null), /SLA_OWNER_NEEDS_STORE_ENQUIRY_ACCESS/);
    await saveLeadSla(org.id, creator.id, facility.id, policy, null, new Date('2026-01-01T00:00:00Z'));
    const lead = await createManualLead(scope, {
      facilityId: facility.id, source: 'Phone in', submissionId: randomUUID(),
      firstName: 'Private Fixture Name', lastName: 'Test', phone: '+27000000000',
    });
    assert.equal(lead.assignedToId, primary.id);
    const messages: EmailMessage[] = [];
    const send = async (message: EmailMessage) => { messages.push(message); };
    await Promise.all([processLeadAssignmentNotices(org.id, send), processLeadAssignmentNotices(org.id, send)]);
    assert.deepEqual(messages.map(m => m.to), [primary.email]);
    assert.match(messages[0].text, new RegExp(lead.id));
    assert.doesNotMatch(messages[0].text, /Private Fixture Name|27000000000/);

    const historical = await db.lead.create({ data: { facilityId: facility.id, stage: 'LOST', source: 'Phone', assignedToId: creator.id } });
    await assert.rejects(assignLead(scope, historical.id, { updatedAt: new Date(0).toISOString(), assignedToId: primary.id }), /CONFLICT/);
    await assert.rejects(assignLead(scope, historical.id, { updatedAt: historical.updatedAt.toISOString(), assignedToId: creator.id + '-missing' }), /LEAD_ASSIGNEE_INELIGIBLE/);
    await assignLead(scope, historical.id, { updatedAt: historical.updatedAt.toISOString(), assignedToId: primary.id });
    const changed = await db.lead.findUniqueOrThrow({ where: { id: historical.id } });
    assert.equal(changed.assignedToId, primary.id);
    assert.equal(changed.stage, 'LOST');
    assert.equal(changed.lossReason, null);

    await processLeadSla(org.id, send);
    assert.equal(messages.length, 1);
    await db.lead.update({ where: { id: lead.id }, data: { createdAt: new Date('2026-01-02T06:00:00Z') } });
    await Promise.all([processLeadSla(org.id, send), processLeadSla(org.id, send)]);
    assert.deepEqual(messages.map(m => m.to), [primary.email, escalation.email]);
    assert.equal((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).assignedToId, escalation.id);
    assert.equal(await db.auditEvent.count({ where: { entityId: lead.id, action: 'lead.assigned' } }), 1);
    assert.match(messages[1].text, /assigned to you/);
    await processLeadAssignmentNotices(org.id, send);
    assert.equal(messages.length, 2);
  } finally {
    await db.organisation.delete({ where: { id: org.id } });
    await db.$disconnect();
  }
});
