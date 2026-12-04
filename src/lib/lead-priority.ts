import type { SavedLeadAttribution } from "./lead-attribution";
import { southAfricaDateKey } from "./south-africa-time";

type PriorityLead = {
  stage: string;
  source: string;
  attribution?: SavedLeadAttribution | null;
  createdAt: string;
  originalSubmissionDate?: string | null;
  notes: string | null;
  expectedMoveIn: string | null;
  desiredUnitType: { name: string } | null;
  customer: { email: string | null; phone: string | null } | null;
  reservations: { status: string }[];
};

const day = 86_400_000;
const intentPoints: Readonly<Record<string, number>> = {
  NEW: 10,
  CONTACTED: 12,
  QUALIFIED: 13,
  QUOTED: 14,
  VIEWING_BOOKED: 15,
};

const enquiryRoutePoints: Readonly<Record<string, number>> = {
  whatsapp: 20,
  phone: 20,
  "phone in": 20,
  "walk-in": 20,
  walkin: 20,
  public_walk_in: 20,
  public_booking: 20,
  public_website: 20,
  public_viewing: 20,
  public_quote_form: 15,
  "google ads form": 15,
  messenger: 15,
  "facebook messenger": 15,
  "instagram dm": 15,
  website: 10,
  email: 10,
  sms: 10,
  "facebook ads form": 10,
  "instagram ads form": 10,
};

const googleSearchCampaigns = new Set(["stor24_midrand_brand", "stor24_midrand_search", "stor24_micro_warehouse"]);

function channelPoints(lead: PriorityLead) {
  const source = lead.source.trim().toLowerCase();
  const route = Object.hasOwn(enquiryRoutePoints, source) ? enquiryRoutePoints[source] : 0;
  const attribution = lead.attribution;
  // The native form already accounts for its platform.
  if (["google ads form", "facebook ads form", "instagram ads form"].includes(source) || !attribution) {
    return { route, acquisition: 0 };
  }
  if (attribution.method === "whatsapp_ad") return { route, acquisition: 2 };
  if (attribution.source === "google" && attribution.medium === "cpc") {
    const search = googleSearchCampaigns.has(attribution.advertising?.campaign ?? "");
    return { route, acquisition: search ? 5 : 3 };
  }
  if (attribution.source === "google" && attribution.medium === "organic") return { route, acquisition: 3 };
  if (["facebook", "instagram", "meta"].includes(attribution.source) && ["paid_social", "cpc", "display"].includes(attribution.medium)) {
    return { route, acquisition: 2 };
  }
  return { route, acquisition: 0 };
}

export const priorityLabels = {
  hot: "Hot",
  warm: "Warm",
  qualify: "Qualify",
  cold: "Cold",
  unknown: "Needs details",
};

function localDay(value: string | null) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? Date.parse(southAfricaDateKey(date)) : NaN;
}

function notedTiming(notes: string, receivedDay: number): number {
  const answers = [...notes.matchAll(/^(?:Move-in timing|Timing|Preferred start):[ \t]*(.+)$/gim)];
  if (answers.length !== 1) return NaN;

  const answer = answers[0][1].trim().toLowerCase().replace(/[.!]+$/, "");
  const iso = answer.match(/^(20\d{2})-(\d{2})-(\d{2})$/);
  const local = answer.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2})$/);
  if (iso || local) {
    const [year, month, date] = iso ? iso.slice(1) : [local![3], local![2], local![1]];
    const key = [year, month.padStart(2, "0"), date.padStart(2, "0")].join("-");
    const time = Date.parse(key);
    return Number.isFinite(time) && new Date(time).toISOString().startsWith(key) ? time : NaN;
  }

  if (/^(?:asap|a\.s\.a\.p|as soon as possible|urgent(?:ly)?|immediately|today|right now)$/.test(answer)) return receivedDay;
  if (answer === "tomorrow") return receivedDay + day;
  const window = answer.match(/^within (?:the next |next )?(\d{1,2}|a|one) (days?|weeks?|months?)$/);
  if (!window) return NaN;
  const length = window[1] === "a" || window[1] === "one" ? 1 : Number(window[1]);
  const unit = window[2].startsWith("week") ? 7 : window[2].startsWith("month") ? 30 : 1;
  return receivedDay + length * unit * day;
}

export function leadMoveInTiming(lead: Pick<PriorityLead, "createdAt" | "originalSubmissionDate" | "expectedMoveIn" | "notes">, today: number) {
  const createdDay = localDay(lead.createdAt);
  const originalDay = Date.parse(lead.originalSubmissionDate ?? "");
  const receivedDay = originalDay <= createdDay ? originalDay : createdDay;
  const moveIn = lead.expectedMoveIn
    ? localDay(lead.expectedMoveIn)
    : notedTiming(lead.notes ?? "", receivedDay);
  const days = (moveIn - today) / day;
  const timingUnconfirmed = !Number.isFinite(days) || days < 0;
  const urgent = days >= 0 && days <= 3;
  return { days, receivedDay, timingUnconfirmed, urgent };
}

export function leadPriority(lead: PriorityLead, today: number) {
  if (["RESERVED", "HANDOVER_REVIEW", "WON", "LOST"].includes(lead.stage)
    || lead.reservations.some(booking => ["ACTIVE", "CONVERTED"].includes(booking.status))
    || lead.source === "Staff training only"
    || /\.invalid$/i.test(lead.customer?.email?.trim() ?? "")) return null;

  const { days, receivedDay, timingUnconfirmed, urgent } = leadMoveInTiming(lead, today);
  const timing = timingUnconfirmed ? 0 : urgent ? 25 : days <= 7 ? 20 : days <= 30 ? 12 : 5;
  const capturedRequirement = [...(lead.notes ?? "").matchAll(/^(?:Space requirement|Items \/ quantity|Storage use|Unit size):[ \t]*(.+)$/gim)]
    .some(([, answer]) => /[a-z0-9]/i.test(answer) && !/^(?:not provided(?: yet)?|not sure|unknown|n\/?a|none|no|yes|unsure|other|storage|space|self.storage|business|personal)[.!]?$/i.test(answer.trim()));
  const requirements = lead.desiredUnitType ? 15 : capturedRequirement ? 10 : 0;
  const phone = lead.customer?.phone?.trim() ? 5 : 0;
  const email = lead.customer?.email?.trim() ? 5 : 0;
  const contactToConfirm = !phone && !email;
  const intent = !contactToConfirm || lead.stage !== "NEW" ? (intentPoints[lead.stage] ?? 0) : 0;
  const { route, acquisition } = channelPoints(lead);
  const evidencePoints = timing + intent + requirements + phone + email + route + acquisition;
  const age = (today - receivedDay) / day;
  // A timestamp alone does not turn an empty enquiry into a scored lead.
  const freshness = !evidencePoints || age < 0 ? 0 : age === 0 ? 10 : age <= 3 ? 7 : age <= 7 ? 4 : age <= 14 ? 2 : 0;
  const points = evidencePoints + freshness;
  const urgencyAdjustment = urgent ? Math.max(0, 75 - points) : 0;
  const score = points + urgencyAdjustment;
  const band: keyof typeof priorityLabels = !score ? "unknown" : score >= 75 ? "hot" : score >= 45 ? "warm"
    : timingUnconfirmed || contactToConfirm ? "qualify" : "cold";

  return {
    band, score: score || null, timingUnconfirmed, urgent, contactToConfirm,
    breakdown: { route, acquisition, intent, requirements, phone, email, timing, freshness, urgencyAdjustment },
  };
}
