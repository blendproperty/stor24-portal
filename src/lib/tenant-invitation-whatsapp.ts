import { normalizeTwilioRecipient } from "@/lib/integrations/twilio-provider";
import { hasWhatsAppConsent, WHATSAPP_TEMPLATE_ENV } from "@/lib/whatsapp";

export function tenantInvitationWhatsAppBlock(phone: string | null, consent: unknown) {
  if (!phone || !normalizeTwilioRecipient(phone)) return "A valid saved mobile number is required.";
  if (!hasWhatsAppConsent(consent)) return "This tenant has not opted in to WhatsApp.";
  if (!/^HX[0-9a-f]{32}$/i.test(process.env[WHATSAPP_TEMPLATE_ENV.TENANT_PORTAL_INVITATION] ?? "") ||
    !process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN || !process.env.TWILIO_WHATSAPP_FROM) {
    return "The approved My STOR24 WhatsApp template or sender is not configured.";
  }
  return null;
}
