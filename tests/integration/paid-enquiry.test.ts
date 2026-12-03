import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { GET as metaVerify, POST as meta } from '../../src/app/api/integrations/meta/lead/route';
import { defaultLeadSla } from '../../src/lib/lead-sla-policy';
import { processLeadAssignmentNotices } from '../../src/lib/lead-assignment';
import { db } from '../../src/lib/db';
import { POST as google } from '../../src/app/api/integrations/google-ads/lead/route';
import { POST as whatsapp } from '../../src/app/api/integrations/whatchimp/website-incoming/route';
import { captureWhatChimpEnquiry } from '../../src/lib/whatchimp-enquiry-service';
import { keyHash, WHAT_CHIMP_DOMAIN } from '../../src/lib/whatchimp-enquiry-contract';
import { googleEnquiryReviewContact, googleEnquiryReviewEvent } from '../../src/lib/paid-enquiry-contract';
import { capturePaidEnquiry } from '../../src/lib/paid-enquiry-service';

test('paid lead routes authenticate, ignore test data and reconcile concurrent contact deliveries', async () => {
  assert.equal(process.env.MERCHANDISE_DB_TEST, 'isolated-ci');
  assert.equal(new URL(process.env.DATABASE_URL!).hostname, 'localhost');
  const seed = randomUUID();
  const key = randomBytes(24).toString('hex');
  const signingKey = randomBytes(32);
  process.env.GOOGLE_ADS_STOR24_LEAD_WEBHOOK_KEY = key;
  process.env.WHATCHIMP_STOR24_INCOMING_SECRET = 'whsec_' + signingKey.toString('base64');
  const org = await db.organisation.create({ data: { name: 'Paid enquiry fixture', slug: seed } });
  try {
    const facility = await db.facility.create({ data: {
      organisationId: org.id, code: seed, name: 'Fixture Midpoint', publicSlug: 'midpoint', publicBookingEnabled: true,
    } });
    const where = { facilityId: facility.id };
    const fields = [
      { column_id: 'PHONE_NUMBER', string_value: '082 000 0101' },
      { column_id: 'EMAIL', string_value: 'Fixture@example.com' },
      { column_id: 'FIRST_NAME', string_value: 'Fixture' },
      { column_id: 'LAST_NAME', string_value: 'Lead' },
      { column_id: 'CUSTOM_QUESTION', column_name: 'What is your space requirement?', string_value: '12 desks' },
      { column_id: 'CUSTOM_QUESTION', column_name: 'When do you plan to move in or start using the space?', string_value: 'Next month' },
    ];
    const googleRequest = (overrides: Record<string, unknown> = {}) => google(new Request('http://localhost', {
      method: 'POST', body: JSON.stringify({
        form_id: 438607306900, campaign_id: '24458642099', lead_id: 'fixture-google',
        google_key: key, user_column_data: fields, ...overrides,
      }),
    }));
    const whatsappRequest = (text: string, id = 'evt_fixture') => {
      const channel = { id: 'ch_fixture', type: 'whatsapp', phone: '+27600186824' };
      const payload = JSON.stringify({ id, type: 'message.incoming', test: false, channel,
        contact: { phone: '+27820000101' }, data: { message: { channel, text, direction: 'incoming', type: 'text' } },
      });
      const seconds = String(Math.floor(Date.now() / 1000));
      const signature = createHmac('sha256', signingKey).update(id + '.' + seconds + '.' + payload).digest('base64');
      return whatsapp(new Request('http://localhost', { method: 'POST', body: payload,
        headers: { 'webhook-id': id, 'webhook-timestamp': seconds, 'webhook-signature': 'v1,' + signature },
      }));
    };
    assert.equal((await googleRequest({ google_key: 'wrong' })).status, 401);
    assert.equal((await googleRequest({ form_id: 123 })).status, 422);
    assert.equal((await googleRequest({ is_test: true, campaign_id: 123, user_column_data: [] })).status, 200);
    assert.equal((await whatsappRequest('Hi, please help', 'evt_unrelated')).status, 204);
    assert.equal(await db.lead.count({ where }), 0);
    const answerFields = (space: string, timing: string) => fields.map((field, index) =>
      index === 4 ? { ...field, string_value: space } : index === 5 ? { ...field, string_value: timing } : field);
    const job = { lead_id: 'job-fixture', user_column_data: answerFields("Good day, I'm looking for a job", 'Immediately') };
    assert.deepEqual((await Promise.all([googleRequest(job), googleRequest(job)])).map(r => r.status), [200, 200]);
    assert.equal((await googleRequest({ lead_id: 'junk-fixture', user_column_data: answerFields('anything', 'asdf') })).status, 200);
    assert.equal((await googleRequest({ lead_id: 'timing-fixture', user_column_data: answerFields('some pallets', 'qwerty') })).status, 200);
    assert.equal((await googleRequest({ lead_id: 'role-fixture', user_column_data: answerFields('General Worker', 'Today') })).status, 200);
    const held = await db.webhookInbox.findMany({ where: { ...where, ...googleEnquiryReviewEvent, status: 'PENDING' } });
    assert.equal(held.length, 4);
    assert.equal(held.find(event => event.externalEventId === 'job-fixture')?.failureCode, 'POSSIBLE_JOB_ENQUIRY');
    assert.equal(held.find(event => event.externalEventId === 'role-fixture')?.failureCode, 'POSSIBLE_JOB_ENQUIRY');
    const junk = held.find(event => event.externalEventId === 'junk-fixture')!;
    assert.equal(junk.failureCode, 'MISSING_STORAGE_DETAILS');
    assert.equal(held.find(event => event.externalEventId === 'timing-fixture')?.failureCode, 'MISSING_STORAGE_DETAILS');
    assert.equal(await db.lead.count({ where }), 0);
    assert.equal(await db.customer.count({ where: { organisationId: org.id } }), 0);
    const reviewer = await db.user.create({ data: { organisationId: org.id, name: 'Fixture reviewer', email: `reviewer-${seed}@example.invalid` } });
    const review = (event: typeof junk, action: 'release' | 'dismiss', organisationId = org.id) =>
      capturePaidEnquiry({ ...googleEnquiryReviewContact.parse(event.payload), eventId: event.externalEventId, source: 'Google Ads form' }, {
        action, actorId: reviewer.id, inboxId: event.id, facilityId: facility.id, organisationId,
      });
    await assert.rejects(review(junk, 'release', 'wrong-organisation'), /FORBIDDEN/);
    assert.equal(await review(junk, 'dismiss'), 'dismissed');
    assert.equal((await googleRequest({ lead_id: junk.externalEventId })).status, 200);
    assert.equal(await db.lead.count({ where }), 0);
    assert.deepEqual((await db.webhookInbox.findUniqueOrThrow({ where: { id: junk.id } })).payload, {});
    const enquiry = "Hi! I'm looking for micro warehouse space for my business. What are your monthly rates?";
    assert.deepEqual((await Promise.all([googleRequest(), googleRequest(), whatsappRequest(enquiry)])).map(r => r.status), [200, 200, 204]);
    assert.equal(await db.lead.count({ where }), 1);
    const lead = await db.lead.findFirstOrThrow({ where });
    const connection = await db.configurationProfile.create({ data: {
      organisationId: org.id, facilityId: facility.id, domain: WHAT_CHIMP_DOMAIN, name: 'bot475943', status: 'READY',
      config: { enabled: true, botId: '475943', keyHash: keyHash(key), facilityId: facility.id },
    } });
    const result = await captureWhatChimpEnquiry(connection.id, { action: 'start', botId: '475943', phone: '+27820000101' });
    assert.equal(result.leadReference, lead.id);
    assert.equal(await db.lead.count({ where }), 1);
    assert.equal(await db.auditEvent.count({ where: { ...where, action: 'paid_enquiry.received' } }), 2);
    const conflictingFields = fields.map(field => field.column_id === 'EMAIL'
      ? { ...field, string_value: 'different@example.com' } : field);
    await db.customer.update({ where: { id: lead.customerId! }, data: { email: 'fixture@example.com' } });
    assert.equal((await googleRequest({ campaign_id: '123' })).status, 422);
    assert.equal((await googleRequest({ lead_id: 'conflicting-google', user_column_data: conflictingFields })).status, 200);
    assert.equal((await googleRequest({ lead_id: 'conflicting-google', user_column_data: conflictingFields })).status, 200);
    assert.equal((await googleRequest({ lead_id: 'another-conflicting-google', user_column_data: conflictingFields })).status, 200);
    assert.equal(await db.lead.count({ where: { ...where, customerId: null } }), 1);
    assert.equal(await db.customer.count({ where: { organisationId: org.id } }), 1);
    assert.equal(await db.reservation.count({ where }), 0);
    const inbox = held.find(event => event.externalEventId === 'timing-fixture')!;
    assert.deepEqual((await Promise.all([review(inbox, 'release'), review(inbox, 'release')])).sort(), ['matched', 'replay']);
    assert.equal(await db.lead.count({ where }), 2);
    const directFields = answerFields("I'm unemployed and need storage for my tools", 'Not sure yet')
      .map(field => field.column_id === 'PHONE_NUMBER' ? { ...field, string_value: '082 000 0102' }
        : field.column_id === 'EMAIL' ? { ...field, string_value: 'other-renter@example.com' } : field);
    assert.equal((await googleRequest({ lead_id: 'private-genuine', user_column_data: directFields })).status, 200);
    const privateLead = await db.lead.findFirstOrThrow({ where: { ...where, customer: { phone: '+27820000102' } }, include: { customer: true } });
    assert.match(privateLead.notes ?? '', /Space requirement: I'm unemployed and need storage for my tools\nMove-in timing: Not sure yet/);
    assert.equal(privateLead.customer?.companyName, null);
  } finally {
    delete process.env.GOOGLE_ADS_STOR24_LEAD_WEBHOOK_KEY;
    delete process.env.WHATCHIMP_STOR24_INCOMING_SECRET;
    await db.organisation.delete({ where: { id: org.id } });
  }
});


test('Meta form only accepts signed exact-form leads and routes one self-storage enquiry to its owner', async t => {
  assert.equal(process.env.MERCHANDISE_DB_TEST, 'isolated-ci');
  assert.equal(new URL(process.env.DATABASE_URL!).hostname, 'localhost');
  const seed = randomUUID();
  const secret = randomBytes(32).toString('hex');
  const verifyToken = randomBytes(32).toString('hex');
  const pageToken = 'fixture-page-token';
  const pageId = '1193468067180296';
  const formId = '111234567890';
  const graphId = '2222345678901234567';
  process.env.META_STOR24_LEAD_APP_SECRET = secret;
  process.env.META_STOR24_LEAD_VERIFY_TOKEN = verifyToken;
  process.env.META_STOR24_LEAD_PAGE_TOKEN = pageToken;
  process.env.META_STOR24_LEAD_FORM_ID = formId;
  const org = await db.organisation.create({ data: { name: 'Meta enquiry fixture', slug: seed } });
  try {
    const facility = await db.facility.create({ data: {
      organisationId: org.id, code: seed, name: 'Fixture Midpoint', publicSlug: 'midpoint', publicBookingEnabled: true,
    } });
    const owner = await db.user.create({ data: { organisationId: org.id, name: 'Fixture assignee', email: `fixture-${seed}@example.invalid` } });
    const role = await db.role.create({ data: { organisationId: org.id, name: 'Sales', permissions: ['leads.*'] } });
    await db.roleAssignment.create({ data: { userId: owner.id, roleId: role.id, facilityId: facility.id } });
    await db.configurationProfile.create({ data: {
      organisationId: org.id, facilityId: facility.id, domain: 'LEAD_SLA', name: 'policy', status: 'READY',
      config: { ...defaultLeadSla, defaultOwnerEmail: owner.email },
    } });

    const url = (token: string) => new Request(`http://localhost?hub.mode=subscribe&hub.challenge=1234&hub.verify_token=${token}`);
    assert.equal(metaVerify(url('wrong')).status, 403);
    assert.equal(await metaVerify(url(verifyToken)).text(), '1234');
    const webhook = (fromPage = pageId, fromForm = formId, signing = secret, numericIds = false) => {
      const change = { field: 'leadgen', value: { page_id: fromPage, form_id: fromForm, leadgen_id: graphId } };
      const json = JSON.stringify({ object: 'page', entry: [{ id: fromPage, changes: [change, change] }] });
      const body = numericIds ? json.replaceAll(`"${graphId}"`, graphId).replaceAll(`"${pageId}"`, pageId) : json;
      const signature = 'sha256=' + createHmac('sha256', signing).update(body).digest('hex');
      return meta(new Request('http://localhost', { method: 'POST', body, headers: { 'x-hub-signature-256': signature } }));
    };

    const fields = [
      { name: 'full_name', values: ['Fixture Facebook'] },
      { name: 'email', values: ['fixture@example.com'] },
      { name: 'phone_number', values: ['082 000 0101'] },
      { name: 'what_do_you_need_to_store?', values: ['household_items_or_furniture'] },
      { name: 'when_do_you_need_storage?', values: ['within_the_next_30_days'] },
    ];
    let graphForm = '333234567890';
    let graphCalls = 0;
    let providerAvailable = true;
    t.mock.method(globalThis, 'fetch', async (request: URL, init?: RequestInit) => {
      graphCalls++;
      assert.equal(request.origin, 'https://graph.facebook.com');
      assert.equal(request.pathname, `/v25.0/${graphId}`);
      assert.equal(request.searchParams.get('access_token'), null);
      assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${pageToken}`);
      return providerAvailable
        ? Response.json({ id: graphId, form_id: graphForm, field_data: fields })
        : new Response(null, { status: 503 });
    });

    assert.equal((await webhook(pageId, formId, 'wrong')).status, 401);
    assert.equal((await webhook('123', formId)).status, 200);
    assert.equal((await webhook(pageId, '123')).status, 200);
    assert.equal(graphCalls, 0);
    assert.equal((await webhook()).status, 422);
    assert.equal(await db.lead.count({ where: { facilityId: facility.id } }), 0);
    providerAvailable = false;
    assert.equal((await webhook()).status, 503);
    providerAvailable = true;
    graphForm = formId;
    assert.deepEqual((await Promise.all([webhook(), webhook(pageId, formId, secret, true)])).map(r => r.status), [200, 200]);
    assert.equal(graphCalls, 4);
    const lead = await db.lead.findFirstOrThrow({ where: { facilityId: facility.id } });
    assert.equal(await db.lead.count({ where: { facilityId: facility.id } }), 1);
    assert.equal(lead.productLine, 'STORAGE');
    assert.equal(lead.source, 'Facebook Ads form');
    assert.equal(lead.assignedToId, owner.id);
    assert.match(lead.notes ?? '', /household items or furniture.*\nTiming: within the next 30 days/);
    assert.equal(lead.stage, 'NEW');
    assert.equal((await db.customer.findUniqueOrThrow({ where: { id: lead.customerId! } })).phone, '+27820000101');
    const addresses: string[] = [];
    await processLeadAssignmentNotices(org.id, async email => { addresses.push(email.to); });
    assert.deepEqual(addresses, [owner.email]);
    assert.equal(await db.reservation.count({ where: { facilityId: facility.id } }), 0);
  } finally {
    delete process.env.META_STOR24_LEAD_APP_SECRET;
    delete process.env.META_STOR24_LEAD_VERIFY_TOKEN;
    delete process.env.META_STOR24_LEAD_PAGE_TOKEN;
    delete process.env.META_STOR24_LEAD_FORM_ID;
    await db.organisation.delete({ where: { id: org.id } });
  }
});

test.after(async () => db.$disconnect());
