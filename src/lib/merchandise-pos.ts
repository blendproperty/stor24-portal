import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { facilityWhere, type RequestScope } from "@/lib/scope";
import { priceMerchandise } from "@/lib/tenant-merchandise";

export const merchandisePosEnabled = () => process.env.MERCHANDISE_POS_ENABLED === "true";

const id = z.string().min(1).max(100);
export const merchandisePosSchema = z.object({
  facilityId: id,
  unitId: id,
  terminalReference: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{6,32}$/)
    .refine(value => !/^\d{13,}$/.test(value.replaceAll("-", "")), "Use the transaction reference from the terminal slip."),
  paidAmount: z.string().regex(/^(?:0|[1-9]\d{0,6})\.\d{2}$/),
  items: z.array(z.object({
    productId: id,
    quantity: z.number().int().min(1).max(100),
    unitPrice: z.string().regex(/^(?:0|[1-9]\d{0,11})\.\d{2}$/),
  }).strict()).min(1).max(50),
}).strict().refine(value => new Set(value.items.map(item => item.productId)).size === value.items.length, "Duplicate products.");

export const posSaleSelect = {
  id: true, terminalReference: true, unitNumber: true, total: true, items: true, createdAt: true,
} as const;

const saleLines = z.array(z.object({
  name: z.string(), sku: z.string(), quantity: z.number(), unitPriceZar: z.string(), lineTotalZar: z.string(),
}));

export function serializePosSale(sale: { id: string; total: { toFixed(digits: number): string }; terminalReference: string; unitNumber: string | null; createdAt: Date; items: unknown }) {
  return { ...sale, total: sale.total.toFixed(2), createdAt: sale.createdAt.toISOString(), items: saleLines.parse(sale.items) };
}

export async function recordMerchandiseSale(scope: RequestScope, input: z.infer<typeof merchandisePosSchema>) {
  const { organisationId, userId } = scope;
  const { facilityId, unitId, terminalReference, paidAmount } = input;
  const items = [...input.items].sort((a, b) => a.productId.localeCompare(b.productId));
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([unitId, paidAmount, items.map(item => [item.productId, item.quantity, item.unitPrice])]))
    .digest("hex");
  const key = { facilityId, terminalReference };

  return db.$transaction(async tx => {
    const facility = await tx.facility.findFirst({
      where: { AND: [facilityWhere(scope), { id: facilityId, active: true, organisation: { currency: "ZAR" } }] },
      select: { id: true },
    });
    if (!facility) throw new Error("FACILITY_FORBIDDEN");

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["merchandise-pos", facilityId, terminalReference])}, 0))`;
    const existing = await tx.merchandisePosSale.findUnique({
      where: { facilityId_terminalReference: key },
      select: { ...posSaleSelect, fingerprint: true },
    });
    if (existing) {
      const { fingerprint: savedFingerprint, ...sale } = existing;
      if (savedFingerprint !== fingerprint) throw new Error("MERCHANDISE_POS_REFERENCE_USED");
      return sale;
    }

    const unit = await tx.unit.findFirst({
      where: { id: unitId, facilityId, combinedIntoUnitId: null },
      select: { number: true },
    });
    if (!unit?.number.trim()) throw new Error("MERCHANDISE_POS_UNIT_UNAVAILABLE");

    const products = await tx.product.findMany({
      where: { organisationId, facilityId, active: true, id: { in: items.map(item => item.productId) } },
    });
    const priced = priceMerchandise(items, products);
    if (Number(priced.total) <= 0 || priced.total !== paidAmount ||
      priced.items.some((item, index) => item.unitPriceZar !== items[index].unitPrice)) {
      throw new Error("MERCHANDISE_POS_PRICE_CHANGED");
    }
    const sale = await tx.merchandisePosSale.create({
      data: { ...key, unitId, unitNumber: unit.number, fingerprint, organisationId, operatorId: userId, total: priced.total, items: priced.items },
      select: posSaleSelect,
    });

    for (const item of priced.items) {
      const changed = await tx.$executeRaw`
        UPDATE "Product" SET "quantityOnHand" = "quantityOnHand" - ${item.quantity}, "updatedAt" = NOW()
        WHERE "id" = ${item.productId} AND "facilityId" = ${facilityId} AND "organisationId" = ${organisationId}
          AND "active" = true AND "sellingPrice" = ${item.unitPriceZar}::decimal
          AND "quantityOnHand" - "quantityReserved" >= ${item.quantity}`;
      if (changed !== 1) throw new Error("MERCHANDISE_UNAVAILABLE");
      await tx.stockMovement.create({
        data: {
          productId: item.productId, quantity: -item.quantity, type: "SALE", createdById: userId,
          reference: sale.id, reason: "Counter merchandise card sale",
        },
      });
    }
    await tx.auditEvent.create({
      data: { organisationId, facilityId, actorId: userId, action: "merchandise_pos.recorded", entityType: "MerchandisePosSale", entityId: sale.id },
    });
    return sale;
  });
}
