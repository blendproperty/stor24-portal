import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { normalizeEnquiryPhone } from './paid-enquiry-contract';

export const metaId = z.string().regex(/^\d{1,25}$/);
const pageId = '1193468067180296';
const notification = z.object({ page_id: metaId, form_id: metaId, leadgen_id: metaId });
const delivery = z.object({
  object: z.literal('page'),
  entry: z.array(z.object({
    id: metaId,
    changes: z.array(z.object({ field: z.string(), value: z.unknown() })).max(100),
  })).max(100),
});
const graphLead = z.object({
  id: metaId,
  form_id: metaId,
  field_data: z.array(z.object({
    name: z.string().min(1).max(150),
    values: z.array(z.string().trim().max(500)).max(5),
  })).max(50),
});

export function hasMetaLeadSignature(body: Buffer, signature: string | null, secret: string) {
  if (!signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  return timingSafeEqual(Buffer.from(signature.slice(7), 'hex'), expected);
}

export function parseMetaDelivery(body: string): unknown {
  return JSON.parse(body, (key: string, value: unknown, context?: { source?: string }) => {
    if (typeof value !== 'number' || !['id', 'page_id', 'form_id', 'leadgen_id'].includes(key)) return value;
    return context?.source ?? (Number.isSafeInteger(value) ? String(value) : value);
  });
}

export function metaLeadIds(body: unknown, formId: string) {
  const parsed = delivery.safeParse(body);
  if (!parsed.success) return null;
  const ids = new Set<string>();
  for (const entry of parsed.data.entry) {
    if (entry.id !== pageId) continue;
    for (const change of entry.changes) {
      if (change.field !== 'leadgen') continue;
      const value = notification.safeParse(change.value);
      if (!value.success) return null;
      if (value.data.page_id === pageId && value.data.form_id === formId) ids.add(value.data.leadgen_id);
    }
  }
  return ids.size <= 25 ? [...ids] : null;
}

export function readMetaLead(input: unknown, leadId: string, formId: string) {
  const parsed = graphLead.safeParse(input);
  if (!parsed.success || parsed.data.id !== leadId || parsed.data.form_id !== formId) return null;
  const fields = new Map(parsed.data.field_data.map(field => [field.name.replace(/\?$/, ''), field.values[0]]));
  const phone = normalizeEnquiryPhone(fields.get('phone_number') ?? '');
  const email = z.email().safeParse(fields.get('email')?.toLowerCase());
  const name = fields.get('full_name') || fields.get('first_name') || '';
  if (!phone || !email.success || !name) return null;
  const lastName = fields.get('last_name') || undefined;
  const answer = (label: string, key: string) => {
    const value = fields.get(key)?.replaceAll('_', ' ');
    return value ? `${label}: ${value}` : null;
  };
  return {
    eventId: leadId, phone, email: email.data, firstName: name.slice(0, 100), lastName: lastName?.slice(0, 100),
    requirements: [
      answer('Storage use', 'what_do_you_need_to_store'),
      answer('Timing', 'when_do_you_need_storage'),
    ].filter(Boolean).join('\n'),
  };
}
