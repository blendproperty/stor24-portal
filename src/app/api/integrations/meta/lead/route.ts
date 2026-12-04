import { createHmac } from 'node:crypto';
import { hasMetaLeadSignature, metaId, metaLeadIds, parseMetaDelivery, readMetaLead } from '@/lib/meta-lead-contract';
import { matchesLeadWebhookToken } from '@/lib/paid-enquiry-contract';
import { capturePaidEnquiry } from '@/lib/paid-enquiry-service';
import { boundedEnquiryBytes } from '@/lib/whatchimp-enquiry-body';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };
const reply = (status: number) => new Response(null, { status, headers });

export function GET(request: Request) {
  const token = process.env.META_STOR24_LEAD_VERIFY_TOKEN;
  if (!token || token.length < 32) return reply(503);
  const params = new URL(request.url).searchParams;
  const presented = params.get('hub.verify_token');
  const challenge = params.get('hub.challenge');
  if (params.get('hub.mode') !== 'subscribe' || !presented || !challenge || !/^\d{1,64}$/.test(challenge)
    || !matchesLeadWebhookToken(presented, token)) return reply(403);
  return new Response(challenge, { headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });
}

export async function POST(request: Request) {
  const secret = process.env.META_STOR24_LEAD_APP_SECRET;
  const pageToken = process.env.META_STOR24_LEAD_PAGE_TOKEN;
  const form = metaId.safeParse(process.env.META_STOR24_LEAD_FORM_ID);
  if (!secret || !pageToken || !form.success) return reply(503);

  let bytes: Buffer;
  try { bytes = await boundedEnquiryBytes(request, 65536); }
  catch { return reply(413); }
  if (!hasMetaLeadSignature(bytes, request.headers.get('x-hub-signature-256'), secret)) return reply(401);

  let ids: string[] | null;
  try { ids = metaLeadIds(parseMetaDelivery(bytes.toString('utf8')), form.data); }
  catch { return reply(400); }
  if (!ids) return reply(400);

  const signal = AbortSignal.timeout(8000);
  const proof = createHmac('sha256', secret).update(pageToken).digest('hex');
  const results = await Promise.allSettled(ids.map(async id => {
    const url = new URL(`https://graph.facebook.com/v25.0/${id}`);
    url.searchParams.set('fields', 'id,form_id,field_data');
    url.searchParams.set('appsecret_proof', proof);
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${pageToken}` }, cache: 'no-store', redirect: 'error', signal,
    });
    if (!response.ok) throw Error('META_LEAD_UNAVAILABLE');
    const enquiry = readMetaLead(await response.json(), id, form.data);
    if (enquiry) await capturePaidEnquiry({ ...enquiry, source: 'Facebook Ads form' });
    return Boolean(enquiry);
  }));
  if (results.some(result => result.status === 'rejected')) return reply(503);
  return reply(results.some(result => result.status === 'fulfilled' && !result.value) ? 422 : 200);
}
