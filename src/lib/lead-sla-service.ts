import {db} from '@/lib/db';
import {Prisma} from '@/generated/prisma/client';
import {businessDeadline,defaultLeadSla,leadSlaSchema,slaFromStoreHours} from './lead-sla-policy';
import { eligibleLeadOwner, queueLeadAssignment } from './lead-assignment';
import {emailProvider,escapeEmailHtml,type EmailMessage} from './email';
const DOMAIN='LEAD_SLA',STATE='LEAD_SLA_ESCALATION';
export async function leadSlaView(org:string,facilityId:string,now=new Date()){
  const facility=await db.facility.findFirst({where:{id:facilityId,organisationId:org},select:{id:true,name:true}});if(!facility)throw Error('FORBIDDEN');
  const profile=await db.configurationProfile.findFirst({where:{organisationId:org,facilityId,domain:DOMAIN,name:'policy'}});const store=await db.configurationProfile.findFirst({where:{organisationId:org,facilityId,domain:'STORE_INFORMATION',name:'Default',status:'READY'},select:{config:true,updatedAt:true}});const imported=slaFromStoreHours(store?.config);const policy=profile?leadSlaSchema.parse(profile.config):imported??defaultLeadSla;const calendarSource=profile?'Saved SLA policy':imported?'Saved store office hours':'Unconfirmed example hours';
  const leads=await db.lead.findMany({where:{facilityId,facility:{organisationId:org},stage:{notIn:['WON','LOST']}},select:{id:true,stage:true,createdAt:true,assignedTo:{select:{name:true}}},orderBy:{createdAt:'desc'},take:2001});if(leads.length>2000)throw Error('SLA_LEAD_LIMIT');
  const events=leads.length?await db.$queryRaw<{entityId:string;firstResponseAt:Date}[]>`SELECT "entityId", MIN("occurredAt") AS "firstResponseAt" FROM "AuditEvent" WHERE "organisationId"=${org} AND "facilityId"=${facilityId} AND "entityType"='Lead' AND  "action" IN ('lead.updated', 'lead.stage_changed') AND "entityId" IN (${Prisma.join(leads.map(l=>l.id))}) AND "after"->>'stage' IN ('CONTACTED','QUALIFIED','QUOTED','VIEWING_BOOKED','RESERVED','WON','LOST') GROUP BY "entityId"`:[];
  const states=await db.configurationProfile.findMany({where:{organisationId:org,facilityId,domain:STATE,name:{in:leads.map(l=>l.id)}}});
  return {facility,policy,calendarSource,revision:profile?.updatedAt.toISOString()??null,rows:leads.map(l=>{const first=events.find(e=>e.entityId===l.id);const due=businessDeadline(l.createdAt,policy);const state=states.find(p=>p.name===l.id);return {id:l.id,stage:l.stage,createdAt:l.createdAt.toISOString(),assignedTo:l.assignedTo?.name??null,dueAt:due.toISOString(),firstResponseAt:first?.firstResponseAt.toISOString()??null,overdue:!first&&l.stage==='NEW'&&due<now,lateResponse:!!first&&first.firstResponseAt>due,escalation:state?.status??'NOT_SENT'};})};
}
export async function saveLeadSla(org:string,actorId:string,facilityId:string,input:unknown,revision:string|null,now=new Date()){const policy=leadSlaSchema.parse(input);await db.$transaction(async tx=>{const facility=await tx.facility.findFirst({where:{id:facilityId,organisationId:org}});if(!facility)throw Error('FORBIDDEN');await tx.$queryRaw`SELECT "id" FROM "Facility" WHERE "id"=${facilityId} FOR UPDATE`;const old=await tx.configurationProfile.findFirst({where:{organisationId:org,facilityId,domain:DOMAIN,name:'policy'}});if((old?.updatedAt.toISOString()??null)!==revision)throw Error('SLA_CONFIG_CONFLICT');const previous=old?leadSlaSchema.parse(old.config):null;
    for (const email of [policy.defaultOwnerEmail, policy.escalationOwnerEmail]) {
      if (email && !await eligibleLeadOwner(tx, org, facilityId, { email })) throw Error('SLA_OWNER_NEEDS_STORE_ENQUIRY_ACCESS');
    }
    policy.activeFrom=policy.enabled?(previous?.enabled&&previous.activeFrom?previous.activeFrom:now.toISOString()):null;const result=await tx.configurationProfile.upsert({where:{organisationId_facilityId_domain_name:{organisationId:org,facilityId,domain:DOMAIN,name:'policy'}},create:{organisationId:org,facilityId,domain:DOMAIN,name:'policy',status:'READY',config:policy},update:{config:policy,status:'READY'}});await tx.auditEvent.create({data:{organisationId:org,facilityId,actorId,action:'lead.sla.policy.updated',entityType:'ConfigurationProfile',entityId:result.id,after:{enabled:policy.enabled,hours:policy.hours,recipientCount:policy.recipients.length,windowCount:policy.windows.length}}});},{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});return leadSlaView(org,facilityId);}
export async function processLeadSla(org: string, send = (message: EmailMessage) => emailProvider().send(message)) {
  const configs = await db.configurationProfile.findMany({ where: { organisationId: org, domain: DOMAIN, status: 'READY' } });
  let sent = 0, review = 0, claimed = 0;
  for (const config of configs) {
    const facilityId = config.facilityId;
    if (!facilityId) continue;
    const view = await leadSlaView(org, facilityId);
    const { policy } = view;
    if (!policy.enabled || !policy.activeFrom) continue;
    const activeFrom = policy.activeFrom;
    const lead = view.rows.slice().reverse().find(row => row.overdue && row.escalation === 'NOT_SENT' && row.createdAt >= activeFrom);
    if (!lead) continue;

    const claim = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Lead" WHERE "id" = ${lead.id} FOR UPDATE`;
      const current = await tx.configurationProfile.findUnique({ where: { id: config.id } });
      if (!current || current.status !== 'READY' || current.updatedAt.toISOString() !== view.revision) return null;
      const live = await tx.lead.findFirst({ where: { id: lead.id, facilityId, stage: 'NEW' } });
      if (!live || await tx.configurationProfile.findFirst({ where: { organisationId: org, facilityId, domain: STATE, name: lead.id } })) return null;
      const responded = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "AuditEvent"
        WHERE "organisationId" = ${org} AND "facilityId" = ${facilityId}
          AND "entityType" = 'Lead' AND "entityId" = ${lead.id}
          AND "action" IN ('lead.updated', 'lead.stage_changed')
          AND "after"->>'stage' IN ('CONTACTED','QUALIFIED','QUOTED','VIEWING_BOOKED','RESERVED','WON','LOST')
        LIMIT 1`;
      if (responded.length) return null;

      const escalationEmail = policy.escalationOwnerEmail;
      const owner = escalationEmail ? await eligibleLeadOwner(tx, org, facilityId, { email: escalationEmail }) : null;
      const needsReview = Boolean(escalationEmail && !owner);
      const state = await tx.configurationProfile.create({
        data: { organisationId: org, facilityId, domain: STATE, name: lead.id,
          status: needsReview ? 'REVIEW_REQUIRED' : 'CLAIMED',
          config: { dueAt: lead.dueAt, claimedAt: new Date().toISOString(), accepted: 0, recipientCount: policy.recipients.length,
            ...(needsReview ? { reason: 'ESCALATION_OWNER_INELIGIBLE' } : {}) },
        },
      });
      if (owner && owner.id !== live.assignedToId) {
        await tx.lead.update({ where: { id: lead.id }, data: { assignedToId: owner.id } });
        await queueLeadAssignment(tx, org, facilityId, lead.id, null);
        await tx.auditEvent.create({ data: { organisationId: org, facilityId, action: 'lead.assigned', entityType: 'Lead',
          entityId: lead.id, before: { assignedToId: live.assignedToId }, after: { assignedToId: owner.id, reason: 'RESPONSE_SLA' },
        } });
      }
      return { state, ownerEmail: owner?.email, needsReview };
    });
    if (!claim) continue;
    claimed++;
    if (claim.needsReview) { review++; continue; }

    let accepted = 0;
    try {
      for (const recipient of policy.recipients) {
        const link = `https://portal.stor24.co.za/leads?lead=${encodeURIComponent(lead.id)}`;
        const assignment = recipient.email === claim.ownerEmail ? ' Follow-up is assigned to you.' : '';
        const summary = `An enquiry at ${view.facility.name} has passed its ${policy.hours}-business-hour first-response deadline.${assignment}`;
        await send({ to: recipient.email, subject: 'STOR24 enquiry SLA - follow-up needed',
          text: `${summary} Review it in the staff portal: ${link}`,
          html: `<p>${escapeEmailHtml(summary)}</p><p><a href="${escapeEmailHtml(link)}">Review the enquiry</a></p>`,
          dlp: { organisationId: org, facilityId, resourceId: lead.id, approvedRecipient: recipient.email },
        });
        accepted++;
      }
    } catch { /* A possibly accepted send requires review before retrying. */ }
    const reviewRequired = accepted !== policy.recipients.length;
    await db.$transaction([
      db.configurationProfile.update({ where: { id: claim.state.id }, data: {
        status: reviewRequired ? 'REVIEW_REQUIRED' : 'SENT',
        config: { dueAt: lead.dueAt, accepted, recipientCount: policy.recipients.length, completedAt: new Date().toISOString() },
      } }),
      db.auditEvent.create({ data: { organisationId: org, facilityId, action: 'lead.sla.escalated', entityType: 'Lead', entityId: lead.id,
        after: { accepted, recipientCount: policy.recipients.length, reviewRequired },
      } }),
    ]);
    if (reviewRequired) review++;
    else sent++;
  }
  return { checkedAt: new Date().toISOString(), claimed, sent, review };
}
