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
  user_column_data: z.array(z.object({
    column_id: z.string(),
    column_name: z.string().optional(),
    string_value: z.string().trim().max(500).optional(),
  })).max(40).optional(),
});

export const googleEnquiryReviewEvent = {
  provider: 'GOOGLE_ADS',
  eventType: 'lead_form.job_enquiry_review',
} as const;

export const googleEnquiryReviewContact = z.object({
  phone: z.string().regex(/^\+[1-9]\d{7,14}$/),
  email: z.email(),
  firstName: z.string().max(100).optional(),
  lastName: z.string().max(100).optional(),
  companyName: z.string().max(160).optional(),
  requirements: z.string().max(1800).optional(),
});

const googleContactColumns = new Set([
  'FULL_NAME', 'FIRST_NAME', 'LAST_NAME', 'EMAIL', 'PHONE_NUMBER', 'PHONE_NUMBER_VERIFIED',
  'POSTAL_CODE', 'COMPANY_NAME', 'JOB_TITLE', 'WORK_EMAIL', 'WORK_PHONE', 'STREET_ADDRESS',
  'CITY', 'REGION', 'COUNTRY',
]);

const jobRoleOnly = /^(?:general worker|warehouse worker|packer|picker|forklift (?:driver|operator)|security guard|cleaner|driver|job(?:s| application| vacancy)?|vacanc(?:y|ies)|employment|learnership|internship)$/;
const jobRequests = [
  /^(?:(?:i am|i'm) )?(?:looking|searching) for (?:paid )?(?:work(?!\s*space)|employment|(?:a |any )?jobs?)\b/,
  /^(?:(?:i (?:want|would like) to|i am|i'm) )?appl(?:y|ying) for (?:a |the |any )?(?:job|position|vacancy|learnership|internship)\b/,
  /^(?:do you (?:have|offer)|are there) (?:any |open )?(?:jobs|vacancies|learnerships|internships)\b/,
  /^(?:(?:can|may|could) i|(?:where|how) (?:can|do) i) (?:send|submit|upload) (?:my |a )?(?:cv|r[eé]sum[eé])\b/,
];
const storageDetails = /\b(?:storage|stor(?:e|ing)|stock|inventory|furniture|couches?|sofas?|desks?|chairs?|beds?|mattress(?:es)?|boxes|cartons?|pallets?|tools?|equipment|belongings|goods|documents|archives?|files|supplies|materials|machinery|parts|vehicles?|cars?|trailers?|tyres?|bikes?|containers?|merchandise|deliveries|e[- ]?commerce|distribution|fulfilment|warehous(?:e|ing)|household|appliances|luggage)\b/i;
const spaceDimensions = /\b[1-9]\d*(?:[.,]\d+)?\s*(?:m[²³23]|sqm\b|sq\.?\s*(?:m|ft)\b|square\s+met(?:res?|ers?)\b|(?:by|x|×)\s*\d)/i;
const vagueAnswer = /^(?:storage|space|warehouse|micro[- ]warehouse|unit|yes|no|none|anything|something|n\/?a|asap|any|test|help|please help|price|quote)\W*$/i;
const timingDetails = /\b(?:asap|available|immediately|today|tomorrow|soon|possible|urgent(?:ly)?|not sure|unsure|undecided|not decided|flexible|still planning|weeks?|weekend|days?|months?|years?|monday|tuesday|wednesday|thursday|friday|saturday|sunday|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|20[2-9]\d|\d{1,2}[./-]\d{1,2})\b/i;

function isEmploymentEnquiry(value: string) {
  const text = value.normalize('NFKC').toLowerCase().replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ').replace(/[.!?]+$/, '').trim();
  if (jobRoleOnly.test(text)) return true;
  return text.split(/[.!?;]\s+/).some(sentence => {
    const request = sentence.replace(/^(?:hi|hello|good (?:morning|day|afternoon))[,.!]?\s+/, '');
    return jobRequests.some(pattern => pattern.test(request));
  });
}

function describesStorage(value: string) {
  return !vagueAnswer.test(value) && (spaceDimensions.test(value) || storageDetails.test(value));
}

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
  const columns = payload.user_column_data ?? [];
  const fields = new Map(columns.map(column => [column.column_id, column.string_value]));
  const phone = normalizeEnquiryPhone(fields.get('PHONE_NUMBER') ?? '');
  const email = z.email().safeParse(fields.get('EMAIL')?.toLowerCase());
  if (!phone || !email.success) return null;
  // This exact form has two custom questions. Preserve repeated provider column IDs.
  const answers = columns.filter(column => !googleContactColumns.has(column.column_id) && column.string_value);
  const requirements = answers.map(column => {
    const label = /space requirement/i.test(column.column_name ?? '') ? 'Space requirement'
      : /move in or start using/i.test(column.column_name ?? '') ? 'Move-in timing' : 'Form answer';
    return `${label}: ${column.string_value}`;
  }).join('\n').slice(0, 1800);
  const jobEnquiry = answers.some(column => isEmploymentEnquiry(column.string_value ?? ''))
    || isEmploymentEnquiry(fields.get('COMPANY_NAME') ?? '');
  const hasStorageDetails = answers.some((space, index) =>
    !/move in or start using/i.test(space.column_name ?? '')
    && describesStorage(space.string_value ?? '')
    && answers.some((timing, otherIndex) => index !== otherIndex
      && !/space requirement/i.test(timing.column_name ?? '')
      && timingDetails.test(timing.string_value ?? '')));
  return {
    test: false,
    eventId: payload.lead_id,
    phone,
    email: email.data,
    firstName: fields.get('FIRST_NAME')?.slice(0, 100) || fields.get('FULL_NAME')?.slice(0, 100) || undefined,
    lastName: fields.get('LAST_NAME')?.slice(0, 100) || undefined,
    companyName: fields.get('COMPANY_NAME')?.slice(0, 160) || undefined,
    requirements: requirements || undefined,
    reviewReason: jobEnquiry ? 'POSSIBLE_JOB_ENQUIRY' as const
      : !hasStorageDetails ? 'MISSING_STORAGE_DETAILS' as const : undefined,
  } as const;
}

export function isMicroWarehouseWhatsAppEnquiry(text: string) {
  return /^hi!? i['’]m looking for micro[ -]warehouse space for my business\. what are your monthly rates\?$/i
    .test(text.trim().replace(/\s+/g, ' '));
}
