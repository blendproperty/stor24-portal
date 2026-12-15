import { southAfricaDateKey } from "@/lib/south-africa-time";

export const MIDPOINT_LEASABLE_AREA = 5300;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !datePattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function moveInPeriod(from: unknown, to: unknown, now: Date) {
  const today = southAfricaDateKey(now);
  const monthStart = `${today.slice(0, 7)}-01`;
  const valid = isDateKey(from) && isDateKey(to) && from <= to && to <= today && from >= "1900-01-01";
  const invalid = !valid && (from !== undefined || to !== undefined);
  return { from: valid ? from : monthStart, to: valid ? to : today, today, invalid };
}

type Amount = { toString(): string } | number | string | null;
export function hundredths(value: Amount) {
  const text = value?.toString() ?? "";
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const [whole, fractional = ""] = text.split(".");
  const result = Number(whole) * 100 + Number(fractional.padEnd(2, "0"));
  return Number.isSafeInteger(result) ? result : null;
}

export function warehouseArea(units: { status: string; combined: boolean; area: Amount; tenancyIds: (string | null)[] }[], handedOver: ReadonlySet<string>) {
  let occupied = 0;
  let reviewUnits = 0;
  for (const unit of units) {
    if (unit.status !== "OCCUPIED" && !unit.tenancyIds.length) continue;
    const tenancyId = unit.tenancyIds[0];
    const area = hundredths(unit.area);
    if (unit.combined || unit.status !== "OCCUPIED" || unit.tenancyIds.length !== 1 || !tenancyId || !handedOver.has(tenancyId) || !area) {
      reviewUnits++;
      continue;
    }
    occupied += area;
  }
  const total = MIDPOINT_LEASABLE_AREA;
  const valid = !reviewUnits && occupied <= total * 100;
  return {
    total, reviewUnits, exceedsCapacity: occupied > total * 100,
    occupied: valid ? occupied / 100 : null,
    remaining: valid ? (total * 100 - occupied) / 100 : null,
    percent: valid ? occupied / total : null,
  };
}

/** Keep the first confirmed handover for each tenancy. Retrospective records can carry the actual date. */
export function moveInIds(events: { entityId: string; occurredAt: Date; after: unknown }[], period: ReturnType<typeof moveInPeriod>) {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    if (seen.has(event.entityId)) continue;
    seen.add(event.entityId);
    const recordedOn = southAfricaDateKey(event.occurredAt);
    const actual = (event.after as { handedOverOn?: unknown } | null)?.handedOverOn;
    const date = isDateKey(actual) && actual <= recordedOn ? actual : recordedOn;
    if (date >= period.from && date <= period.to) result.push(event.entityId);
  }
  return result;
}

export function moveInRent(ids: string[], tenancies: { id: string; currency: string; rate: Amount; originalOccupancyEligible: boolean }[]) {
  const byId = new Map(tenancies.map(tenancy => [tenancy.id, tenancy]));
  let cents = 0;
  let count = 0;
  let reviewCount = 0;
  for (const id of ids) {
    const tenancy = byId.get(id);
    const amount = tenancy?.currency === "ZAR" && tenancy.originalOccupancyEligible ? hundredths(tenancy.rate) : null;
    if (amount === null) { reviewCount++; continue; }
    cents += amount;
    count++;
  }
  return { amount: reviewCount ? null : cents / 100, count, reviewCount };
}
