import { MerchandisePos } from "@/components/merchandise-pos";
import { db } from "@/lib/db";
import { merchandisePosEnabled, posSaleSelect, serializePosSale } from "@/lib/merchandise-pos";
import { MERCHANDISE_POS_PERMISSION } from "@/lib/permissions";
import { facilityWhere, requirePermissionScope } from "@/lib/scope";

export const metadata = { title: "Merchandise POS", manifest: "/merchandise-pos.webmanifest" };

export default async function MerchandisePosPage() {
  const scope = await requirePermissionScope(MERCHANDISE_POS_PERMISSION);
  const facilities = await db.facility.findMany({
    where: { ...facilityWhere(scope), active: true, organisation: { currency: "ZAR" } },
    orderBy: { name: "asc" },
    select: {
      id: true, name: true,
      units: {
        where: { combinedIntoUnitId: null },
        orderBy: { number: "asc" },
        select: { id: true, number: true },
      },
      products: {
        where: { organisationId: scope.organisationId, active: true },
        orderBy: { name: "asc" },
        select: { id: true, name: true, sku: true, category: true, barcode: true, imageUrl: true, sellingPrice: true, quantityOnHand: true, quantityReserved: true },
      },
      merchandisePosSales: {
        where: { organisationId: scope.organisationId },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: posSaleSelect,
      },
    },
  });
  return <MerchandisePos enabled={merchandisePosEnabled()} facilities={facilities.map(facility => ({
      id: facility.id,
      name: facility.name,
      units: facility.units.filter(unit => unit.number.trim()),
      products: facility.products.map(({ sellingPrice, quantityOnHand, quantityReserved, ...product }) => ({
        ...product, unitPrice: sellingPrice.toFixed(2), available: Math.max(0, quantityOnHand - quantityReserved),
      })),
      sales: facility.merchandisePosSales.map(serializePosSale),
    }))} />;
}
