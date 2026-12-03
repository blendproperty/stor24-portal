import { PageHeader } from '@/components/page-header';
import { requirePermission } from '@/lib/auth-guards';
import { currentRoleAccess } from '@/lib/current-role-access';
import { db } from '@/lib/db';
import { googleEnquiryReviewContact, googleEnquiryReviewEvent } from '@/lib/paid-enquiry-contract';
import { capturePaidEnquiry } from '@/lib/paid-enquiry-service';
import { formatSouthAfricaDateTime } from '@/lib/south-africa-time';
import { revalidatePath } from 'next/cache';
import Link from 'next/link';

export const metadata = { title: 'Held Google Ads enquiries' };
export const dynamic = 'force-dynamic';

async function resolveHeldEnquiry(id: string, action: 'release' | 'dismiss') {
  'use server';
  if (action !== 'release' && action !== 'dismiss') throw new Error('FORBIDDEN');
  const auth = await requirePermission('leads.manage');
  const event = await db.webhookInbox.findFirst({
    where: { id, ...googleEnquiryReviewEvent, organisationId: auth.organisationId, status: 'PENDING',
      facilityId: auth.allowedFacilityIds === null ? { not: null } : { in: auth.allowedFacilityIds } },
  });
  if (!event?.facilityId) return;
  if (action === 'release') await requirePermission('leads.create', event.facilityId);
  const contact = googleEnquiryReviewContact.parse(event.payload);
  await capturePaidEnquiry({ ...contact, source: 'Google Ads form', eventId: event.externalEventId }, {
    actorId: auth.user.id, organisationId: auth.organisationId, facilityId: event.facilityId,
    inboxId: event.id, action,
  });
  revalidatePath('/leads/google-review');
  revalidatePath('/leads');
}

export default async function GoogleEnquiryReviewPage() {
  const auth = await requirePermission('leads.manage');
  const events = await db.webhookInbox.findMany({
    where: { ...googleEnquiryReviewEvent, organisationId: auth.organisationId, status: 'PENDING',
      facilityId: auth.allowedFacilityIds === null ? { not: null } : { in: auth.allowedFacilityIds } },
    orderBy: { receivedAt: 'asc' },
    take: 100,
  });
  return <div className="page-stack">
    <PageHeader eyebrow="Customers & sales" title="Held Google Ads enquiries"
      description="Review possible job enquiries and submissions with unclear storage details. Release genuine enquiries into Lead to lease." />
    <Link href="/leads" className="button button-secondary">Back to Lead to lease</Link>
    <section className="panel google-enquiry-review">
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Received</th><th>Contact</th><th>Form answers</th><th>Review</th></tr></thead>
          <tbody>{events.map(event => {
            const result = googleEnquiryReviewContact.safeParse(event.payload);
            if (!result.success || !event.facilityId) return null;
            const contact = result.data;
            return <tr key={event.id}>
              <td>{formatSouthAfricaDateTime(event.receivedAt)}</td>
              <td>{[contact.firstName, contact.lastName].filter(Boolean).join(' ') || 'Name not provided'}
                <span className="secondary-cell">{contact.email}</span>
                <span className="secondary-cell">{contact.phone}</span>
                {contact.companyName && <span className="secondary-cell">{contact.companyName}</span>}
              </td>
              <td>{contact.requirements?.split('\n').map((line, index) =>
                <div key={index}>{line}</div>) ?? 'No storage answers provided'}</td>
              <td>
                <div>{event.failureCode === 'POSSIBLE_JOB_ENQUIRY' ? 'Possible job enquiry' : 'Storage details need review'}</div>
                {currentRoleAccess(auth.user.roleAssignments, 'leads.create', event.facilityId).allowed &&
                  <form action={resolveHeldEnquiry.bind(null, event.id, 'release')}>
                    <button className="button button-secondary" type="submit">Release to leads</button>
                  </form>}
                <form action={resolveHeldEnquiry.bind(null, event.id, 'dismiss')}>
                  <button className="button button-secondary" type="submit">Dismiss enquiry</button>
                </form>
              </td>
            </tr>;
          })}
          {!events.length && <tr><td colSpan={4} className="empty-cell">No enquiries waiting for review.</td></tr>}</tbody>
        </table>
      </div>
    </section>
  </div>;
}
