import { randomUUID } from 'node:crypto';
import { Prisma } from '@/generated/prisma/client';
import { db } from '@/lib/db';
import { currentRoleAccess } from './current-role-access';
import { emailProvider, type EmailMessage } from './email';
import { leadSlaSchema } from './lead-sla-policy';

const DOMAIN = 'LEAD_ASSIGNMENT_NOTICE';
type Notice = { leadId: string; userId: string };

export async function eligibleLeadOwner(tx: Prisma.TransactionClient, organisationId: string, facilityId: string, identity: { id: string } | { email: string }) {
  const user = await tx.user.findFirst({
    where: { organisationId, active: true, ...identity },
    include: { roleAssignments: { include: { role: true } } },
  });
  return user && currentRoleAccess(user.roleAssignments, 'leads.view', facilityId).allowed
    && currentRoleAccess(user.roleAssignments, 'leads.manage', facilityId).allowed ? user : null;
}

export async function queueLeadAssignment(tx: Prisma.TransactionClient, organisationId: string, facilityId: string, leadId: string, userId: string | null, needsReview = false) {
  await tx.configurationProfile.updateMany({
    where: { organisationId, facilityId, domain: DOMAIN, status: 'PENDING', config: { path: ['leadId'], equals: leadId } },
    data: { status: 'SKIPPED' },
  });
  if (userId || needsReview) await tx.configurationProfile.create({
    data: { organisationId, facilityId, domain: DOMAIN, name: randomUUID(),
      status: needsReview ? 'REVIEW_REQUIRED' : 'PENDING', config: { leadId, userId } },
  });
}

export async function createRoutedLead(tx: Prisma.TransactionClient, organisationId: string, data: Prisma.LeadUncheckedCreateInput) {
  const profile = await tx.configurationProfile.findUnique({
    where: { organisationId_facilityId_domain_name: { organisationId, facilityId: data.facilityId, domain: 'LEAD_SLA', name: 'policy' } },
  });
  const parsed = leadSlaSchema.safeParse(profile?.config);
  const email = profile?.status === 'READY' && parsed.success ? parsed.data.defaultOwnerEmail : null;
  const owner = email ? await eligibleLeadOwner(tx, organisationId, data.facilityId, { email }) : null;
  const lead = await tx.lead.create({ data: { ...data, assignedToId: email ? owner?.id ?? null : data.assignedToId } });
  if (email) await queueLeadAssignment(tx, organisationId, data.facilityId, lead.id, owner?.id ?? null, !owner);
  return { lead, managed: Boolean(email) };
}

export async function processLeadAssignmentNotices(organisationId: string, send = (message: EmailMessage) => emailProvider().send(message)) {
  const notices = await db.configurationProfile.findMany({
    where: { organisationId, domain: DOMAIN, status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 10,
  });
  for (const notice of notices) {
    if (!notice.facilityId) continue;
    const facilityId = notice.facilityId;
    const { leadId, userId } = notice.config as Notice;
    const email = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Lead" WHERE "id" = ${leadId} FOR UPDATE`;
      const lead = await tx.lead.findFirst({ where: { id: leadId, facilityId, facility: { organisationId } } });
      const relevant = lead?.assignedToId === userId && lead.stage !== 'LOST' && lead.stage !== 'WON';
      const owner = relevant ? await eligibleLeadOwner(tx, organisationId, facilityId, { id: userId }) : null;
      const claimed = await tx.configurationProfile.updateMany({
        where: { id: notice.id, status: 'PENDING' },
        data: { status: owner ? 'SENDING' : relevant ? 'REVIEW_REQUIRED' : 'SKIPPED' },
      });
      return claimed.count ? owner?.email : null;
    });
    if (!email) continue;
    const link = `https://portal.stor24.co.za/leads?lead=${encodeURIComponent(leadId)}`;
    let accepted = false;
    try {
      await send({ to: email, subject: 'STOR24 enquiry assigned to you',
        text: `An enquiry has been assigned to you for follow-up. Open the staff portal: ${link}`,
        html: `<p>An enquiry has been assigned to you for follow-up.</p><p><a href="${link}">Open the enquiry</a></p>`,
        dlp: { organisationId, facilityId, resourceId: leadId, approvedRecipient: email },
      });
      accepted = true;
    } catch { /* A possibly accepted send requires review before retrying. */ }
    await db.$transaction([
      db.configurationProfile.update({ where: { id: notice.id }, data: { status: accepted ? 'ACCEPTED' : 'REVIEW_REQUIRED' } }),
      db.auditEvent.create({ data: { organisationId, facilityId, action: 'lead.assignment.notice', entityType: 'Lead', entityId: leadId, after: { assignedToId: userId, providerAccepted: accepted } } }),
    ]);
  }
  const review = await db.configurationProfile.count({ where: { organisationId, domain: DOMAIN,
    OR: [{ status: 'REVIEW_REQUIRED' }, { status: 'SENDING', updatedAt: { lt: new Date(Date.now() - 600_000) } }],
  } });
  return { checked: notices.length, review };
}
