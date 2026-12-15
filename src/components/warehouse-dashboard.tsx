import Link from "next/link";
import type { getWarehouseDashboard } from "@/lib/warehouse-dashboard-service";

type WarehouseDashboardData = NonNullable<Awaited<ReturnType<typeof getWarehouseDashboard>>>;
const number = new Intl.NumberFormat("en-ZA", { maximumFractionDigits: 2 });
const currency = new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" });
const squareMetres = (area: number | null) => area === null ? "Needs review" : `${number.format(area)} m²`;

export function WarehouseDashboard({ facilityName, area, rent, period }: WarehouseDashboardData) {
  const monthToDate = period.from === `${period.today.slice(0, 7)}-01` && period.to === period.today;
  return <section className="panel panel-spacious warehouse-dashboard" id="warehouse-dashboard" aria-labelledby="warehouse-dashboard-title">
    <div className="panel-heading"><div><p className="eyebrow">{facilityName}</p><h2 id="warehouse-dashboard-title">Warehouse performance</h2></div></div>
    <dl className="warehouse-metrics">
      <div><dt>Total leasable area</dt><dd>{squareMetres(area.total)}</dd><small>Facility capacity</small></div>
      <div><dt>Remaining leasable area</dt><dd>{squareMetres(area.remaining)}</dd><small>Unoccupied space, including reserved or unavailable units</small></div>
      <div><dt>Occupancy by area</dt><dd>{area.percent === null ? "Needs review" : `${area.percent.toFixed(1)}%`}</dd><small>{area.occupied === null ? "Confirmed occupied area needs review" : `${squareMetres(area.occupied)} occupied`}</small></div>
      <div><dt>Move-in rental value</dt><dd>{rent.amount === null ? "Needs review" : currency.format(rent.amount)}</dd><small>{monthToDate ? "Month to date" : "Selected period"} · Agreed monthly rent from signed move-ins</small></div>
    </dl>
    {area.reviewUnits > 0 && <p>{area.reviewUnits} {area.reviewUnits === 1 ? "unit needs" : "units need"} an area or handover review before the remaining area and occupancy can be shown.</p>}
    {area.exceedsCapacity && <p>Confirmed occupied area exceeds the recorded facility capacity. Review the unit areas before using the occupancy figures.</p>}
    {rent.reviewCount > 0 && <p>{rent.reviewCount} {rent.reviewCount === 1 ? "move-in needs" : "move-ins need"} a signed lease or original rental rate review before the total can be shown.</p>}
    <form action="/#warehouse-dashboard" method="get" className="warehouse-filter" aria-label="Move-in rental value dates">
      <label>Move-ins from<input required type="date" name="moveInFrom" defaultValue={period.from} min="1900-01-01" max={period.today}/></label>
      <label>Move-ins through<input required type="date" name="moveInTo" defaultValue={period.to} min="1900-01-01" max={period.today}/></label>
      <button type="submit" className="button button-secondary">Apply dates</button>
      {!monthToDate && <Link href="/#warehouse-dashboard">Reset to month to date</Link>}
    </form>
    {period.invalid && <p role="status">The date range was invalid. Showing month to date instead.</p>}
  </section>;
}
