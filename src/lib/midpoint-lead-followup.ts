import { followupDayEnd } from "./staff-followup-policy";

export const midpointLeadSlug = "midpoint";

type FollowupLead = {
  stage: string;
  source: string;
  customer: { email: string | null } | null;
  reservations: { status: string; journey: string; viewingAt?: string | Date | null }[];
};

export function eligibleMidpointLead(lead: FollowupLead) {
  return ["NEW", "CONTACTED", "QUALIFIED", "QUOTED", "VIEWING_BOOKED"].includes(lead.stage)
    && lead.source !== "Staff training only"
    && !/\.invalid$/i.test(lead.customer?.email?.trim() ?? "")
    && !lead.reservations.some(booking =>
      booking.status === "CONVERTED" || (booking.status === "ACTIVE" && booking.journey === "RENTAL"));
}

export function midpointFollowup(
  lead: FollowupLead & { nextActionAt: string | null; lastStaffReviewAt?: string | null },
  now: Date,
  imminentMoveIn: boolean,
) {
  if (!eligibleMidpointLead(lead)) return null;
  const nowMs = now.getTime();
  const action = lead.nextActionAt ? Date.parse(lead.nextActionAt) : NaN;
  if (action >= followupDayEnd(now).getTime()) return null;
  const latestViewing = Math.max(...lead.reservations.flatMap(booking =>
    booking.journey === "VIEWING" && ["ACTIVE", "EXPIRED"].includes(booking.status) && booking.viewingAt
      ? [new Date(booking.viewingAt).getTime()] : []));
  if (action < nowMs) return { rank: 0, label: "Overdue follow-up", dueAt: action };
  if (imminentMoveIn) return { rank: 1, label: "Move-in within 3 days", dueAt: null };
  if (action >= nowMs) return { rank: 2, label: "Follow-up due today", dueAt: action };
  const reviewedAt = lead.lastStaffReviewAt ? Date.parse(lead.lastStaffReviewAt) : -Infinity;
  if (latestViewing <= nowMs && latestViewing > reviewedAt) {
    return { rank: 3, label: "Viewing follow-up", dueAt: latestViewing };
  }
  return lead.stage === "NEW" ? { rank: 4, label: "First response due", dueAt: null } : null;
}
