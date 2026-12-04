import { southAfricaDateKey } from "./south-africa-time";

type PriorityLead = {
  stage: string;
  source: string;
  createdAt: string;
  notes: string | null;
  expectedMoveIn: string | null;
  desiredUnitType: { name: string } | null;
  customer: { email: string | null; phone: string | null } | null;
  reservations: { status: string }[];
};

const day = 86_400_000;
const intentPoints: Readonly<Record<string, number>> = {
  NEW: 10,
  CONTACTED: 15,
  QUALIFIED: 20,
  QUOTED: 25,
  VIEWING_BOOKED: 30,
};

export const priorityLabels = {
  hot: "Hot",
  warm: "Warm",
  cold: "Cold",
  unknown: "Needs details",
};

function localDay(value: string | null) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? Date.parse(southAfricaDateKey(date)) : NaN;
}

function notedTiming(notes: string, createdAt: string): number {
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

  const created = localDay(createdAt);
  if (/^(?:asap|a\.s\.a\.p|as soon as possible|urgent(?:ly)?|immediately|today|right now)$/.test(answer)) return created;
  if (answer === "tomorrow") return created + day;
  const window = answer.match(/^within (?:the next |next )?(\d{1,2}|a|one) (days?|weeks?|months?)$/);
  if (!window) return NaN;
  const length = window[1] === "a" || window[1] === "one" ? 1 : Number(window[1]);
  const unit = window[2].startsWith("week") ? 7 : window[2].startsWith("month") ? 30 : 1;
  return created + length * unit * day;
}

export function leadPriority(lead: PriorityLead, today: number) {
  if (["RESERVED", "HANDOVER_REVIEW", "WON", "LOST"].includes(lead.stage)
    || lead.reservations.some(booking => ["ACTIVE", "CONVERTED"].includes(booking.status))
    || lead.source === "Staff training only"
    || /\.invalid$/i.test(lead.customer?.email?.trim() ?? "")) return null;

  const moveIn = lead.expectedMoveIn
    ? localDay(lead.expectedMoveIn)
    : notedTiming(lead.notes ?? "", lead.createdAt);
  const days = (moveIn - today) / day;
  const timingUnconfirmed = !Number.isFinite(days) || days < 0;
  const urgent = days >= 0 && days <= 3;
  const timing = timingUnconfirmed ? 0 : urgent ? 35 : days <= 7 ? 25 : days <= 30 ? 15 : 5;
  const capturedRequirement = [...(lead.notes ?? "").matchAll(/^(?:Space requirement|Items \/ quantity|Storage use|Unit size):[ \t]*(.+)$/gim)]
    .some(([, answer]) => /[a-z0-9]/i.test(answer) && !/^(?:not provided(?: yet)?|not sure|unknown|n\/?a|none|no|yes|unsure|other|storage|space|self.storage|business|personal)[.!]?$/i.test(answer.trim()));
  const requirements = lead.desiredUnitType ? 25 : capturedRequirement ? 10 : 0;
  const contacts = Number(Boolean(lead.customer?.email?.trim())) + Number(Boolean(lead.customer?.phone?.trim()));
  const intent = contacts || lead.stage !== "NEW" ? (intentPoints[lead.stage] ?? 0) : 0;
  const points = timing + intent + requirements + contacts * 5;
  const score = urgent ? Math.max(75, points) : points;
  const band: keyof typeof priorityLabels = !score ? "unknown" : score >= 75 ? "hot" : score >= 45 ? "warm" : "cold";

  return { band, score: score || null, timingUnconfirmed, urgent, contactToConfirm: !contacts };
}
