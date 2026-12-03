import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { db } from '../../src/lib/db';
import { POST as google } from '../../src/app/api/integrations/google-ads/lead/route';
import { POST as whatsapp } from '../../src/app/api/integrations/whatchimp/website-incoming/route';
import { captureWhatChimpEnquiry } from '../../src/lib/whatchimp-enquiry-service';
import { keyHash, WHAT_CHIMP_DOMAIN } from '../../src/lib/whatchimp-enquiry-contract';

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
  } finally {
    delete process.env.GOOGLE_ADS_STOR24_LEAD_WEBHOOK_KEY;
    delete process.env.WHATCHIMP_STOR24_INCOMING_SECRET;
    await db.organisation.delete({ where: { id: org.id } });
  }
});
