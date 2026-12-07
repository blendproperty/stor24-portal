import { createRoutedLead } from './lead-assignment';
import { createHash, randomUUID } from 'node:crypto';
import { db } from '@/lib/db';
import { Prisma } from '@/generated/prisma/client';
import { currentRoleAccess } from '@/lib/current-role-access';
import { attachWhatsAppJourney, websiteJourneyReference } from './whatsapp-website-journey';
import { enquiryFields, enquirySummary, intakeCalendar, intakeConfigSchema, intakeHours, WHAT_CHIMP_DOMAIN, WHAT_CHIMP_SESSION, WHAT_CHIMP_NOTICE, type EnquiryField, type EnquiryRequest } from './whatchimp-enquiry-contract';

type AdReferral = { messageId: string; adId: string };

type Session = { phone: string; leadId: string; customerId: string; answers: Partial<Record<EnquiryField, string>>; submitted: boolean; generatedNotes: string; taskId?: string; profileDisplayName?: string };
export async function resolveIntakeCalendar(organisationId: string, facilityId: string) {
  const profiles = await db.configurationProfile.findMany({ where: { organisationId, facilityId, status: 'READY', OR: [{ domain: 'LEAD_SLA', name: 'policy' }, { domain: 'STORE_INFORMATION', name: 'Default' }] }, select: { domain: true, config: true } });
  return intakeCalendar(profiles.find(p => p.domain === 'LEAD_SLA')?.config, profiles.find(p => p.domain === 'STORE_INFORMATION')?.config);
}
export async function captureWhatChimpEnquiry(connectionId: string, input: EnquiryRequest, now = new Date(), verifiedKeyHash?: string, { requireWebsiteReference = false, adReferral, attempt = 0 }: { requireWebsiteReference?: boolean; adReferral?: AdReferral; attempt?: number } = {}): Promise<{ ok: boolean; enquiryKey?: string; leadReference?: string; phase: string; routing: string; staffed: boolean; nextOpening: string | null; timezone: string; message: string }> {
  const connection = await db.configurationProfile.findUnique({ where: { id: connectionId } });
  if (!connection?.facilityId || connection.domain !== WHAT_CHIMP_DOMAIN || connection.status !== 'READY') throw Error('INTAKE_DISABLED');
  const config = intakeConfigSchema.parse(connection.config);
  if (!config.enabled || config.facilityId !== connection.facilityId || config.botId !== input.botId || verifiedKeyHash && verifiedKeyHash !== config.keyHash) throw Error('INTAKE_DISABLED');
  const organisationId = connection.organisationId, facilityId = connection.facilityId;
  const facility = await db.facility.findFirst({ where: { id: facilityId, organisationId, active: true }, select: { id: true } });
  if (!facility) throw Error('INTAKE_DISABLED');
  const hours = intakeHours(now, await resolveIntakeCalendar(organisationId, facilityId));
  const nextOpening = hours.nextOpening?.toISOString() ?? null;
  const routing = hours.staffed ? 'STAFF' : hours.confirmed ? 'AFTER_HOURS' : 'HOURS_REVIEW';
  if (input.action === 'probe') return { ok: true, enquiryKey: '00000000-0000-4000-8000-000000000000', leadReference: 'CONNECTION_TEST_ONLY', phase: 'PROBE', routing, staffed: hours.staffed, nextOpening, timezone: 'Africa/Johannesburg', message: 'STOR24 enquiry connection is ready. No lead was created by this connection test.' };
  const inbox = `https://app.whatchimp.com/all/livechat?subscriber_id=${input.phone.slice(1)}-${input.botId}&from_media=whatsapp`;
  try { return await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${organisationId}:${facilityId}:whatchimp:${input.phone}`}, 0))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${organisationId + ':paid-enquiry:phone:' + input.phone}, 0))`;
    const live = await tx.configurationProfile.findUnique({ where: { id: connectionId } });
    if (!live || live.updatedAt.getTime() !== connection.updatedAt.getTime() || !intakeConfigSchema.parse(live.config).enabled) throw Error('INTAKE_DISABLED');
    const adReceipt = adReferral ? createHash('sha256').update(adReferral.messageId).digest('hex') : undefined;
    if (adReceipt && await tx.auditEvent.findFirst({
      where: { organisationId, facilityId, action: 'whatchimp.ad_referral.received', entityType: 'WhatsAppAdReferral', entityId: adReceipt },
      select: { id: true },
    })) throw Error('INTAKE_AD_REPLAY');
    const suppliedKey = 'enquiryKey' in input ? input.enquiryKey : undefined;
    let record = suppliedKey ? await tx.configurationProfile.findFirst({ where: { organisationId, facilityId, domain: WHAT_CHIMP_SESSION, name: suppliedKey } }) : await tx.configurationProfile.findFirst({ where: { organisationId, facilityId, domain: WHAT_CHIMP_SESSION, ...(input.action === 'route' ? {} : { status: 'CAPTURING' }), config: { path: ['phone'], equals: input.phone } }, orderBy: { createdAt: 'desc' } });
    if (suppliedKey && (!record || (record.config as unknown as Session).phone !== input.phone)) throw Error('INTAKE_NOT_FOUND');
    if (!record && input.action === 'update') throw Error('INTAKE_NOT_FOUND');
    if (!record && input.action === 'submit') throw Error('INTAKE_NOT_FOUND');
    const taggedStart = input.action === 'start' && Boolean(adReferral || websiteJourneyReference(input.incomingMessage));
    const profileDisplayName = taggedStart && (requireWebsiteReference || adReferral) ? input.displayName : undefined;
    const replacesClosedSession = taggedStart && record && await tx.lead.findFirst({
      where: { id: (record.config as unknown as Session).leadId, facilityId, facility: { organisationId }, stage: { in: ['WON', 'LOST'] } },
      select: { id: true },
    });
    if (replacesClosedSession) record = null;
    if (!record) {
      const earlier = await tx.configurationProfile.findFirst({ where: { organisationId, facilityId, domain: WHAT_CHIMP_SESSION, config: { path: ['phone'], equals: input.phone } }, orderBy: { createdAt: 'desc' } });
      const prior = earlier?.config as Session | undefined;
      const reusable = prior ? await tx.customer.findFirst({ where: { id: prior.customerId, organisationId, phone: input.phone, phoneVerifiedAt: null, tenancies: { none: {} }, reservations: { none: {} } } }) : null;
      const captured = input.action === 'start' ? await tx.lead.findMany({
        where: { facilityId, productLine: 'MICRO_WAREHOUSE', stage: 'NEW', source: { in: ['WhatsApp', 'Google Ads form'] },
          customer: { organisationId, phone: input.phone, phoneVerifiedAt: null, tenancies: { none: {} }, reservations: { none: {} } },
          reservations: { none: {} },
        },
        select: { id: true, customerId: true }, take: 2,
      }) : [];
      const existing = captured.length === 1 && captured[0].customerId ? captured[0] : undefined;
      // A previous bot-created prospect may be reused. Never infer tenant identity from a phone match.
      const customer = existing?.customerId ? { id: existing.customerId } : reusable ?? await tx.customer.create({ data: { organisationId, firstName: input.displayName || 'WhatsApp enquiry', phone: input.phone, communicationConsent: { source: 'WHATCHIMP_STORAGE_ENQUIRY', purpose: 'RESPOND_TO_ENQUIRY', recordedAt: now.toISOString(), whatsapp: true, email: false, sms: false, phone: false } } });
      const recipient = config.recipientUserId ? await tx.user.findFirst({ where: { id: config.recipientUserId, organisationId, active: true }, include: { roleAssignments: { include: { role: true } } } }) : null;
      const eligible = recipient && recipient.email.trim().toLowerCase() === config.recipientEmail?.trim().toLowerCase() && currentRoleAccess(recipient.roleAssignments, 'leads.view', facilityId).allowed && currentRoleAccess(recipient.roleAssignments, 'leads.manage', facilityId).allowed;
      const { lead, managed } = existing ? { lead: existing, managed: false } : await createRoutedLead(tx, organisationId, { facilityId, customerId: customer.id, source: 'WhatsApp', stage: 'NEW', nextActionAt: hours.nextOpening, assignedToId: eligible ? recipient.id : null });
      if (!existing && !managed && config.recipientUserId) await tx.configurationProfile.create({ data: { organisationId, facilityId, domain: WHAT_CHIMP_NOTICE, name: lead.id, status: eligible ? 'PENDING' : 'REVIEW_REQUIRED', config: { connectionId, recipientUserId: config.recipientUserId } } });
      const state: Session = { phone: input.phone, leadId: lead.id, customerId: customer.id, answers: {}, submitted: false, generatedNotes: '' };
      if (!existing && !reusable && profileDisplayName) state.profileDisplayName = profileDisplayName;
      record = await tx.configurationProfile.create({ data: { organisationId, facilityId, domain: WHAT_CHIMP_SESSION, name: randomUUID(), status: 'CAPTURING', config: state as unknown as Prisma.InputJsonValue } });
      await tx.auditEvent.create({ data: { organisationId, facilityId, action: 'whatchimp.enquiry.started', entityType: 'Lead', entityId: lead.id, after: { source: 'WhatsApp', stage: 'NEW', sessionId: record.id, routing } } });
      if (!existing) await tx.auditEvent.create({ data: { organisationId, facilityId, action: 'lead.created', entityType: 'Lead', entityId: lead.id, after: { source: 'WhatsApp', stage: 'NEW', customerId: customer.id, customerCreated: !reusable } } });
    }
    const state = record.config as unknown as Session;
    const previousState = JSON.stringify(state);
    const lead = await tx.lead.findFirst({ where: { id: state.leadId, facilityId, customerId: state.customerId, facility: { organisationId } }, select: { id: true, notes: true, stage: true, reservations: { select: { id: true }, take: 1 } } });
    if (!lead) throw Error('INTAKE_NOT_FOUND');
    const messageWithReference = input.action === 'update' ? input.value : 'incomingMessage' in input ? input.incomingMessage : undefined;
    const hasReference = Boolean(websiteJourneyReference(messageWithReference));
    const attached = hasReference && lead.stage === 'NEW' && !state.submitted
      && await attachWhatsAppJourney(tx, { organisationId, facilityId }, lead.id, messageWithReference, now);
    if (adReferral && adReceipt) {
      const attributionScope = { organisationId, facilityId, action: 'lead.attribution.captured', entityType: 'Lead', entityId: lead.id };
      const existing = await tx.auditEvent.findFirst({
        where: { organisationId, facilityId, entityType: 'Lead', entityId: lead.id, action: { in: ['lead.attribution.captured', 'public_lead.created'] }, after: { path: ['attribution'], not: Prisma.AnyNull } },
        select: { id: true },
      });
      if (!existing) await tx.auditEvent.create({ data: { ...attributionScope,
        after: { source: 'WHATSAPP_AD_REFERRAL', attribution: { source: 'meta', medium: 'paid_social', method: 'whatsapp_ad', adId: adReferral.adId } },
      } });
      await tx.auditEvent.create({ data: {
        organisationId, facilityId, action: 'whatchimp.ad_referral.received', entityType: 'WhatsAppAdReferral', entityId: adReceipt,
        after: { leadId: lead.id, attached: !existing },
      } });
    }
    if ((requireWebsiteReference || (replacesClosedSession && !adReferral)) && !attached) throw Error('INTAKE_REFERENCE_NOT_ATTACHED');
    // An in-progress bot can receive the website reference as its current answer.
    if (input.action === 'update' && hasReference) {
      return { ok: false, enquiryKey: record.name, leadReference: lead.id, phase: 'ATTRIBUTION_ONLY',
        routing, staffed: hours.staffed, nextOpening, timezone: 'Africa/Johannesburg',
        message: 'Please answer the storage question without the website reference.' };
    }
    if (input.action === 'update') {
      if (state.submitted) { if (state.answers[input.field] !== input.value) throw Error('INTAKE_SUBMITTED'); }
      else state.answers[input.field] = input.value;
    }
    const submitting = input.action === 'submit' || input.action === 'route';
    const firstSubmit = submitting && !state.submitted;
    if (input.action === 'submit' && enquiryFields.some(f => !state.answers[f])) throw Error('INTAKE_INCOMPLETE');
    if (submitting) state.submitted = true;
    const generatedNotes = enquirySummary(state.answers, inbox, state.submitted);
    const staffNotes = state.generatedNotes && lead.notes?.startsWith(state.generatedNotes) ? lead.notes.slice(state.generatedNotes.length).trimStart() : lead.notes ?? '';
    const notes = staffNotes ? `${generatedNotes}\n\n${staffNotes}` : generatedNotes;
    if (notes.length > 2000) throw Error('INTAKE_NOTES_REVIEW');
    if (notes !== lead.notes) await tx.lead.update({ where: { id: lead.id }, data: { notes, ...(lead.stage === 'NEW' && !lead.reservations.length ? { nextActionAt: hours.nextOpening } : {}) } });
    state.generatedNotes = generatedNotes;
    const name = state.answers.name || profileDisplayName;
    if (name && !state.submitted) {
      const replaceableNames = ['WhatsApp enquiry'];
      if (state.answers.name && state.profileDisplayName) replaceableNames.push(state.profileDisplayName);
      const updated = await tx.customer.updateMany({
        where: { id: state.customerId, organisationId, firstName: { in: replaceableNames }, lastName: null, phoneVerifiedAt: null, tenancies: { none: {} }, reservations: { none: {} } },
        data: { firstName: name.slice(0, 100) },
      });
      if (updated.count) state.profileDisplayName = state.answers.name ? undefined : profileDisplayName;
    }
    if (firstSubmit) {
      const task = await tx.task.create({ data: { organisationId, facilityId, customerId: state.customerId, title: 'WhatsApp storage enquiry — staff follow-up', description: `Review the enquiry in lead to lease: /leads?lead=${encodeURIComponent(lead.id)}\n${inbox}\n${routing === 'STAFF' ? 'Requested during saved working hours.' : 'Queued for the next staffed period.'}`, dueAt: hours.nextOpening } });
      state.taskId = task.id;
      await tx.auditEvent.create({ data: { organisationId, facilityId, action: 'whatchimp.enquiry.submitted', entityType: 'Lead', entityId: lead.id, after: { routing, nextActionAt: nextOpening, taskId: task.id, fieldCount: Object.keys(state.answers).length } } });
    }
    if (JSON.stringify(state) !== previousState) {
      await tx.configurationProfile.update({ where: { id: record.id }, data: { status: state.submitted ? 'SUBMITTED' : 'CAPTURING', config: state as unknown as Prisma.InputJsonValue } });
      if (input.action === 'update') await tx.auditEvent.create({ data: { organisationId, facilityId, action: 'whatchimp.enquiry.answer_saved', entityType: 'Lead', entityId: lead.id, after: { field: input.field, fieldCount: Object.keys(state.answers).length } } });
    }
    const message = !state.submitted ? 'Your enquiry details have been saved.' : hours.staffed ? 'Your enquiry has been saved in STOR24. You can now request our team in this chat. A staff member will reply when available.' : hours.confirmed ? 'Your enquiry has been saved in STOR24. Our team is currently offline and will follow up during the next working hours. You can continue using the storage menu or book online.' : 'Your enquiry has been saved in STOR24 for staff follow-up. We cannot confirm staffed hours right now. You can continue using the storage menu.';
    const phase = input.action === 'update' ? `SAVE_${input.field.toUpperCase()}` : input.action === 'submit' ? 'SUBMITTED' : input.action === 'route' ? 'ROUTED' : 'START';
    return { ok: true, enquiryKey: record.name, leadReference: lead.id, phase, routing, staffed: hours.staffed, nextOpening, timezone: 'Africa/Johannesburg', message };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }); }
  catch (e) { if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2034' && attempt < 2) return captureWhatChimpEnquiry(connectionId, input, now, verifiedKeyHash, { requireWebsiteReference, adReferral, attempt: attempt + 1 }); throw e; }
}
