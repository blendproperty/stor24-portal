import { db } from "@/lib/db";
import { facilityWhere, type RequestScope } from "@/lib/scope";
import { moveInIds, moveInPeriod, moveInRent, warehouseArea } from "@/lib/warehouse-dashboard";

export async function getWarehouseDashboard(
  scope: RequestScope,
  canViewFacility: (id: string) => boolean,
  filter: { moveInFrom?: string | string[]; moveInTo?: string | string[] },
  now = new Date(),
) {
  const facility = await db.facility.findFirst({
    where: { ...facilityWhere(scope), active: true, publicSlug: "midpoint" },
    select: { id: true, name: true },
  });
  if (!facility || !canViewFacility(facility.id)) return null;

  const facilityId = facility.id;
  const period = moveInPeriod(filter.moveInFrom, filter.moveInTo, now);
  const [units, events] = await db.$transaction([
    db.unit.findMany({
      where: { facilityId },
      select: {
        status: true, combinedIntoUnitId: true,
        unitType: { select: { areaSqMetres: true, facilityId: true } },
        occupancies: {
          where: { status: { in: ["ACTIVE", "NOTICE_GIVEN", "TRANSFERRING"] }, OR: [{ endDate: null }, { endDate: { gt: now } }] },
          select: { tenancy: { select: { id: true, facilityId: true, status: true } } },
        },
      },
    }),
    db.auditEvent.findMany({
      where: { organisationId: scope.organisationId, facilityId, entityType: "Tenancy", action: "tenancy.key_handover_confirmed", occurredAt: { lte: now } },
      select: { entityId: true, occurredAt: true, after: true },
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    }),
  ], { isolationLevel: "RepeatableRead" });

  const ids = moveInIds(events, period);
  const signedTenancies = [];
  for (let start = 0; start < ids.length; start += 500) {
    const batch = await db.tenancy.findMany({
      where: {
        id: { in: ids.slice(start, start + 500) }, facilityId,
        status: { in: ["ACTIVE", "NOTICE_GIVEN", "CLOSED"] },
        documents: { some: { type: "LEASE_AGREEMENT", status: "SIGNED", signedAt: { lte: now } } },
      },
      select: {
        id: true, account: { select: { currency: true } },
        occupancies: {
          orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 1,
          select: { monthlyRate: true, status: true, unit: { select: { facilityId: true } } },
        },
      },
    });
    signedTenancies.push(...batch.map(tenancy => {
      const original = tenancy.occupancies[0];
      return {
        id: tenancy.id, currency: tenancy.account.currency, rate: original?.monthlyRate ?? null,
        originalOccupancyEligible: !!original && original.unit.facilityId === facilityId && original.status !== "PENDING" && original.status !== "CANCELLED",
      };
    }));
  }

  const area = warehouseArea(units.map(unit => ({
    status: unit.status,
    combined: unit.combinedIntoUnitId !== null,
    area: unit.unitType.facilityId === facilityId ? unit.unitType.areaSqMetres : null,
    tenancyIds: unit.occupancies.map(({ tenancy }) =>
      tenancy.facilityId === facilityId && (tenancy.status === "ACTIVE" || tenancy.status === "NOTICE_GIVEN") ? tenancy.id : null),
  })), new Set(events.map(event => event.entityId)));

  return { facilityName: facility.name, area, rent: moveInRent(ids, signedTenancies), period };
}
