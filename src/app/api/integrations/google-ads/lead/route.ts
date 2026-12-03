import { boundedEnquiryBytes } from '@/lib/whatchimp-enquiry-body';
import { googleEnquiryPayload, matchesLeadWebhookToken, readGoogleEnquiry } from '@/lib/paid-enquiry-contract';
import { capturePaidEnquiry } from '@/lib/paid-enquiry-service';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };
const reply = (status: number) => new Response(null, { status, headers });

export async function POST(request: Request) {
  const key = process.env.GOOGLE_ADS_STOR24_LEAD_WEBHOOK_KEY;
  if (!key || !/^[a-f0-9]{48}$/.test(key)) return reply(503);
  let body: Buffer;
  try { body = await boundedEnquiryBytes(request, 65536); }
  catch { return reply(413); }
  let payload: unknown;
  try { payload = JSON.parse(body.toString('utf8')); }
  catch { return reply(400); }
  const valid = googleEnquiryPayload.safeParse(payload);
  if (!valid.success) return reply(400);
  if (!matchesLeadWebhookToken(valid.data.google_key, key)) return reply(401);
  const enquiry = readGoogleEnquiry(valid.data);
  if (!enquiry) return reply(422);
  if (enquiry.test) return reply(200);
  try {
    await capturePaidEnquiry({ ...enquiry, source: 'Google Ads form' });
    return reply(200);
  } catch {
    return reply(503);
  }
}
