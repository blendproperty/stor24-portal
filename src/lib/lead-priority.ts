import { southAfricaDateKey } from "./south-africa-time";

type PriorityLead = {
  stage: string;
  source: string;
  expectedMoveIn: string | null;
  desiredUnitType: { name: string } | null;
  customer: { email: string | null; phone: string | null } | null;
  reservations: { status: string }[];
};

const intentPoints: Readonly<Record<string, number>> = {
  QUALIFIED: 10,
  QUOTED: 20,
  VIEWING_BOOKED: 20,
};

export const priorityLabels = {
  hot: "Hot",
  warm: "Warm",
  cold: "Cold",
  unknown: "Needs details",
};

export function leadPriority(lead: PriorityLead, today: number): { band: keyof typeof priorityLabels; score: number | null } | null {
  if (["RESERVED", "HANDOVER_REVIEW", "WON", "LOST"].includes(lead.stage)
    || lead.reservations.some(booking => ["ACTIVE", "CONVERTED"].includes(booking.status))
    || lead.source === "Staff training only"
    || /\.invalid$/i.test(lead.customer?.email?.trim() ?? "")) return null;

  // Move-in is a business date. Compare dates in the store's time zone.
  const moveIn = lead.expectedMoveIn ? new Date(lead.expectedMoveIn) : null;
  const days = moveIn && Number.isFinite(moveIn.getTime())
    ? (Date.parse(southAfricaDateKey(moveIn)) - today) / 86_400_000
    : NaN;
  const urgent = days >= 0 && days <= 3;
  const timing = urgent ? 35 : days <= 7 ? 25 : days <= 30 ? 15 : days > 30 ? 5 : 0;
  // A requested size signals clear requirements, while actual stock and live replies need separate evidence.
  const requirements = lead.desiredUnitType ? 5 : 0;
  const contact = lead.customer?.email?.trim() || lead.customer?.phone?.trim() ? 5 : 0;
  const score = (days < 0 ? 0 : timing) + (intentPoints[lead.stage] ?? 0) + requirements + contact;
  if (urgent) return { band: "hot", score };
  if (!Number.isFinite(days) || days < 0 || !contact) return { band: "unknown", score: null };
  return { band: score >= 45 ? "warm" : "cold", score };
}
