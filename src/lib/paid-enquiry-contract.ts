import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

const googleForm = '438607306900';
const googleCampaign = '24458642099';

export const googleEnquiryPayload = z.object({
  google_key: z.string().min(1).max(50),
  form_id: z.union([z.number().int().safe(), z.string().regex(/^\d{1,20}$/)]),
  campaign_id: z.union([z.number().int().safe(), z.string().regex(/^\d{1,20}$/)]).optional(),
  is_test: z.boolean().optional(),
  lead_id: z.string().min(1).max(512).optional(),
  user_column_data: z.array(z.object({ column_id: z.string(), string_value: z.string().trim().max(500).optional() })).max(40).optional(),
});

export function matchesLeadWebhookToken(key: string, expected: string) {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(key), digest(expected));
}

export function normalizeEnquiryPhone(value: string) {
  const digits = value.replace(/[\s()+.-]/g, '').replace(/^00/, '').replace(/^0(?=\d{9}$)/, '27');
  return /^[1-9]\d{7,14}$/.test(digits) ? '+' + digits : null;
}

export function readGoogleEnquiry(payload: z.infer<typeof googleEnquiryPayload>) {
  if (String(payload.form_id) !== googleForm) return null;
  if (payload.is_test) return { test: true } as const;
  if (String(payload.campaign_id) !== googleCampaign || !payload.lead_id) return null;
  const fields = new Map(payload.user_column_data?.map(column => [column.column_id, column.string_value]));
  const phone = normalizeEnquiryPhone(fields.get('PHONE_NUMBER') ?? '');
  const email = z.email().safeParse(fields.get('EMAIL')?.toLowerCase());
  if (!phone || !email.success) return null;
  return {
    test: false,
    eventId: payload.lead_id,
    phone,
    email: email.data,
    firstName: fields.get('FIRST_NAME')?.slice(0, 100) || fields.get('FULL_NAME')?.slice(0, 100) || undefined,
    lastName: fields.get('LAST_NAME')?.slice(0, 100) || undefined,
    companyName: fields.get('COMPANY_NAME')?.slice(0, 160) || undefined,
  } as const;
}

export function isMicroWarehouseWhatsAppEnquiry(text: string) {
  return /^hi!? i['’]m looking for micro[ -]warehouse space for my business\. what are your monthly rates\?$/i
    .test(text.trim().replace(/\s+/g, ' '));
}
