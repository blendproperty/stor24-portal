import { createRoutedLead } from './lead-assignment';
import { createHash } from 'node:crypto';
import { db } from '@/lib/db';
import { googleEnquiryReviewContact, googleEnquiryReviewEvent } from './paid-enquiry-contract';

type PaidEnquiry = {
  source: 'Google Ads form' | 'WhatsApp' | 'Facebook Ads form';
  eventId: string;
  phone: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  companyName?: string;
  requirements?: string;
  reviewReason?: 'POSSIBLE_JOB_ENQUIRY' | 'MISSING_STORAGE_DETAILS';
};

type GoogleEnquiryDecision = {
  actorId: string;
  organisationId: string;
  facilityId: string;
  inboxId: string;
  action: 'release' | 'dismiss';
};

export async function capturePaidEnquiry(input: PaidEnquiry, decision?: GoogleEnquiryDecision) {
  const facilities = await db.facility.findMany({
    where: { publicSlug: 'midpoint', publicBookingEnabled: true, active: true },
    select: { id: true, organisationId: true },
    take: 2,
  });
  if (facilities.length !== 1) throw new Error('PAID_ENQUIRY_FACILITY_UNAVAILABLE');
  const { id: facilityId, organisationId } = facilities[0];
  if (decision && (input.source !== 'Google Ads form' || decision.facilityId !== facilityId
    || decision.organisationId !== organisationId)) throw new Error('FORBIDDEN');
  const selfStorage = input.source === 'Facebook Ads form';
  const productLine = selfStorage ? 'STORAGE' : 'MICRO_WAREHOUSE';
  const receipt = createHash('sha256').update(input.source + ':' + input.eventId).digest('hex');

  return db.$transaction(async tx => {
    const keys = ['phone:' + input.phone, 'event:' + receipt];
    if (input.email) keys.push('email:' + input.email);
    for (const key of keys.sort()) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${organisationId + ':paid-enquiry:' + key}, 0))`;
    }
    const scope = { organisationId, facilityId, action: 'paid_enquiry.received', entityType: 'PaidEnquiry', entityId: receipt };
    if (await tx.auditEvent.findFirst({ where: scope, select: { id: true } })) return 'replay';

    if (input.source === 'Google Ads form') {
      const reviewKey = { organisationId, provider: googleEnquiryReviewEvent.provider, externalEventId: input.eventId };
      if (decision) {
        const review = await tx.webhookInbox.updateMany({
          where: { ...reviewKey, ...googleEnquiryReviewEvent, facilityId, id: decision.inboxId, status: 'PENDING' },
          data: { status: 'SUCCEEDED', processedAt: new Date(), payload: {} },
        });
        if (!review.count) return 'replay';
        await tx.auditEvent.create({ data: {
          ...scope, action: 'paid_enquiry.job_review_decided', actorId: decision.actorId,
          after: { action: decision.action },
        } });
        if (decision.action === 'dismiss') return 'dismissed';
      } else {
        if (await tx.webhookInbox.findUnique({
          where: { organisationId_provider_externalEventId: reviewKey }, select: { id: true },
        })) return 'replay';
        if (input.reviewReason) {
          const contact = googleEnquiryReviewContact.parse(input);
          await tx.webhookInbox.create({ data: {
            ...reviewKey, ...googleEnquiryReviewEvent, facilityId, payload: contact, failureCode: input.reviewReason,
          } });
          return 'held';
        }
      }
    }

    const matches = await tx.$queryRaw<Array<{ id: string; customerId: string; emailConflict: boolean }>>`
      SELECT l.id, c.id AS "customerId", (c.email IS NOT NULL AND c.email <> '' AND ${input.email ?? ''} <> ''
        AND lower(trim(c.email)) <> ${input.email ?? ''}) AS "emailConflict"
      FROM "Lead" l JOIN "Customer" c ON c.id = l."customerId"
      CROSS JOIN LATERAL (SELECT regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g') AS digits) p
      WHERE l."facilityId" = ${facilityId} AND c."organisationId" = ${organisationId}
        AND l.stage NOT IN ('LOST', 'WON')
        AND ((${selfStorage} AND l."productLine" = 'STORAGE')
          OR (NOT ${selfStorage} AND (l."productLine" = 'MICRO_WAREHOUSE'
            OR l.notes LIKE '%Google Ads native form: Find Room for Your Business.%'
            OR l.notes LIKE '%asked for monthly rates for micro-warehouse space%' OR l.source = 'WhatsApp')))
        AND ((CASE WHEN p.digits ~ '^0[0-9]{9}$' THEN '27' || substr(p.digits, 2)
          WHEN p.digits LIKE '00%' THEN substr(p.digits, 3) ELSE p.digits END) = ${input.phone.slice(1)}
          OR (${input.email ?? ''} <> '' AND lower(trim(c.email)) = ${input.email ?? ''}))
      LIMIT 2`;

    const cleanMatch = matches.length === 1 && !matches[0].emailConflict;
    const needsReview = matches.length > 0 && !cleanMatch;
    let leadId = cleanMatch ? matches[0].id : undefined;
    const reviewKey = needsReview
      ? createHash('sha256').update((selfStorage ? 'STORAGE|' : '') + input.phone + '|' + (input.email ?? '')).digest('hex')
      : undefined;
    if (reviewKey) {
      const previous = await tx.auditEvent.findFirst({
        where: { organisationId, facilityId, action: scope.action, after: { path: ['reviewKey'], equals: reviewKey } },
        orderBy: { occurredAt: 'desc' },
      });
      const previousLeadId = (previous?.after as { leadId?: string } | null)?.leadId;
      if (previousLeadId && await tx.lead.count({ where: { id: previousLeadId, facilityId, customerId: null, stage: 'NEW' } })) {
        leadId = previousLeadId;
      }
    }
    if (cleanMatch && input.source === 'Google Ads form') {
      // Complete an intake-only WhatsApp prospect. Verified customers and existing values are retained.
      await tx.customer.updateMany({
        where: { id: matches[0].customerId, organisationId, phone: input.phone, firstName: 'WhatsApp enquiry',
          email: null, phoneVerifiedAt: null, emailVerifiedAt: null, tenancies: { none: {} }, reservations: { none: {} } },
        data: { firstName: input.firstName || 'WhatsApp enquiry', lastName: input.lastName,
          email: input.email, companyName: input.companyName },
      });
    }
    if (!leadId) {
      // Contact conflicts go to staff without attaching the submission to someone else's record.
      const customer = needsReview ? null : await tx.customer.create({ data: {
        organisationId, firstName: input.firstName || (input.source === 'WhatsApp' ? 'WhatsApp enquiry' : selfStorage ? 'Facebook enquiry' : 'Google Ads enquiry'),
        lastName: input.lastName, companyName: input.companyName, phone: input.phone, email: input.email,
      } });
      const sourceNotes = {
        WhatsApp: 'Inbound WhatsApp enquiry asking for monthly micro-warehouse rates for a business.',
        'Google Ads form': 'Google Ads native form: Find Room for Your Business. Unit size and move-in date are to confirm.',
        'Facebook Ads form': 'Facebook Instant Form: STOR24 Midpoint self-storage quote.',
      };
      const enquiryNotes = [sourceNotes[input.source], input.requirements].filter(Boolean).join('\n');
      const reviewNotes = needsReview ? [
        'Review conflicting CRM contact matches before replying.',
        'Submitted contact: ' + [input.firstName, input.lastName, input.companyName, input.phone, input.email].filter(Boolean).join(' · '),
      ].join('\n') : '';
      const { lead } = await createRoutedLead(tx, organisationId, {
        facilityId, customerId: customer?.id, productLine,
        source: input.source, notes: [enquiryNotes, reviewNotes].filter(Boolean).join('\n'), nextActionAt: new Date(),
      });
      leadId = lead.id;
    }
    await tx.auditEvent.create({ data: {
      ...scope, after: {
        source: input.source, leadId,
        ...(reviewKey ? { reviewKey } : {}),
        ...(input.requirements ? { formAnswers: input.requirements } : {}),
        disposition: needsReview ? 'REVIEW' : cleanMatch ? 'MATCHED' : 'CREATED',
      },
    } });
    return needsReview ? 'review' : cleanMatch ? 'matched' : 'created';
  });
}
