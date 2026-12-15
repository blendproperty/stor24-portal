import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { WarehouseDashboard } from "../src/components/warehouse-dashboard";
import { hundredths, moveInIds, moveInPeriod, moveInRent, warehouseArea } from "../src/lib/warehouse-dashboard";

const now = new Date("2026-12-10T22:10:00Z");
const period = moveInPeriod(undefined, undefined, now);
const unit = (tenancy: string, area: string | null = "10.25") =>
  ({ status: "OCCUPIED", combined: false, area, tenancyIds: [tenancy] });

test("uses Johannesburg month-to-date and checks both custom date bounds", () => {
  assert.deepEqual(period, { from: "2026-12-01", to: "2026-12-11", today: "2026-12-11", invalid: false });
  assert.equal(moveInPeriod(undefined, undefined, new Date("2026-11-30T22:00:00Z")).from, "2026-12-01");
  assert.equal(moveInPeriod("2026-11-29", "2026-12-11", now).from, "2026-11-29");
  for (const [from, to] of [["2026-11-31", "2026-12-01"], ["2026-12-12", "2026-12-12"], ["2026-12-11", "2026-12-10"], [["2026-12-01"], "2026-12-11"], ["2026-12-01", undefined]]) {
    assert.deepEqual(moveInPeriod(from, to, now), { ...period, invalid: true });
  }
});

test("capacity stays fixed, handover consumes area, and move-out frees it", () => {
  const held = { status: "RESERVED", combined: false, area: "8", tenancyIds: [] };
  const movedOut = { status: "AVAILABLE", combined: false, area: "10.25", tenancyIds: [] };
  const combinedChild = { status: "UNAVAILABLE", combined: true, area: "5", tenancyIds: [] };
  const handedOver = new Set(["lease-a"]);
  assert.deepEqual(warehouseArea([unit("lease-a"), held, combinedChild], handedOver), {
    total: 5300, remaining: 5289.75, occupied: 10.25, percent: 1025 / 5300, reviewUnits: 0, exceedsCapacity: false,
  });
  assert.equal(warehouseArea([movedOut], handedOver).remaining, 5300);
});

test("disputed, duplicate, missing and oversized occupied areas do not produce misleading figures", () => {
  for (const candidate of [unit("a", null), unit("a", "0"), unit("b"), { ...unit("a"), combined: true },
    { ...unit("a"), tenancyIds: ["a", "a"] }, { ...unit("a"), tenancyIds: [] }]) {
    const area = warehouseArea([candidate], new Set(["a"]));
    assert.equal(area.reviewUnits, 1);
    assert.equal(area.remaining, null);
    assert.equal(area.percent, null);
  }
  const tooLarge = warehouseArea([unit("a", "5300.01")], new Set(["a"]));
  assert.equal(tooLarge.exceedsCapacity, true);
  assert.equal(tooLarge.remaining, null);
});

test("counts only the first handover and applies actual retrospective dates and SAST day boundaries", () => {
  const event = (entityId: string, when: string, handedOverOn?: string) => ({ entityId, occurredAt: new Date(when), after: handedOverOn ? { handedOverOn } : null });
  const events = [
    event("november", "2026-11-30T21:59:59Z"), event("a", "2026-11-30T22:00:00Z"), event("november", "2026-12-01T08:00:00Z"),
    event("a", "2026-12-06T08:00:00Z"), event("paper", "2026-12-10T08:00:00Z", "2026-12-02"), event("older", "2026-12-10T09:00:00Z", "2026-11-30"),
    event("b", "2026-12-10T22:00:00Z"),
  ];
  assert.deepEqual(moveInIds(events, period), ["a", "paper", "b"]);
  assert.deepEqual(moveInIds(events, moveInPeriod("2026-12-02", "2026-12-02", now)), ["paper"]);
});

test("adds agreed monthly rentals in cents and retains approved zero-rent handovers", () => {
  const tenancy = (id: string, rate: string, currency = "ZAR") => ({ id, rate, currency, originalOccupancyEligible: true });
  const signed = [tenancy("a", "19000"), tenancy("b", "500"), tenancy("staff", "0"), tenancy("unsigned-id", "5000")];
  assert.deepEqual(moveInRent(["a", "b", "staff"], signed), { amount: 19500, count: 3, reviewCount: 0 });
  assert.equal(moveInRent(["a", "unknown"], signed).amount, null);
  assert.equal(moveInRent(["a"], [tenancy("a", "1.5", "USD")]).amount, null);
  assert.equal(hundredths("123.07"), 12307);
});

test("renders four read-only metrics, applies dates to rent and explains incomplete data", () => {
  const area = warehouseArea([unit("a", null)], new Set(["a"]));
  const rent = moveInRent(["a"], []);
  const html = renderToStaticMarkup(<WarehouseDashboard facilityName="Store 1 - Midpoint" area={area} rent={rent} period={period}/>);
  for (const text of ["Total leasable area", "Remaining leasable area", "Occupancy by area", "Move-in rental value", "Needs review", "Month to date", "1 unit needs", "1 move-in needs"]) {
    assert.ok(html.includes(text), text);
  }
  assert.match(html, /name="moveInFrom"[^>]*value="2026-12-01"/);
  assert.match(html, /name="moveInTo"[^>]*value="2026-12-11"/);
});
