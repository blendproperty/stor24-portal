import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { db } from "../../src/lib/db";
import { merchandisePosSchema, recordMerchandiseSale, serializePosSale } from "../../src/lib/merchandise-pos";
import { userRemovalDependencies } from "../../src/lib/staff-user-removal";

test("counter sales enforce unit, store, terminal reference, stock and atomic posting", async t => {
  assert.equal(process.env.MERCHANDISE_DB_TEST, "isolated-ci");
  assert.equal(new URL(process.env.DATABASE_URL!).hostname, "localhost");
  t.after(() => db.$disconnect());

  const prefix = randomUUID();
  const org = await db.organisation.create({ data: { name: "POS fixture", slug: prefix } });
  const foreignOrg = await db.organisation.create({ data: { name: "Other organisation", slug: prefix + "-other" } });
  const store = await db.facility.create({ data: { organisationId: org.id, code: "S1", name: "Synthetic store" } });
  const foreignStore = await db.facility.create({ data: { organisationId: foreignOrg.id, code: "S2", name: "Other store" } });
  const otherStore = await db.facility.create({ data: { organisationId: org.id, code: "S3", name: "Another store" } });
  const unitType = await db.unitType.create({ data: { facilityId: store.id, name: "Synthetic unit type", features: [] } });
  const otherType = await db.unitType.create({ data: { facilityId: otherStore.id, name: "Other unit type", features: [] } });
  const unit = await db.unit.create({ data: { facilityId: store.id, unitTypeId: unitType.id, number: "043", monthlyRate: 500 } });
  const nextUnit = await db.unit.create({ data: { facilityId: store.id, unitTypeId: unitType.id, number: "044", monthlyRate: 500 } });
  const otherUnit = await db.unit.create({ data: { facilityId: otherStore.id, unitTypeId: otherType.id, number: "043", monthlyRate: 500 } });
  const combined = await db.unit.create({ data: { facilityId: store.id, unitTypeId: unitType.id, number: "045", status: "UNAVAILABLE", monthlyRate: 500, combinedIntoUnitId: nextUnit.id } });
  const operator = await db.user.create({ data: { organisationId: org.id, email: prefix + "@example.invalid", name: "Synthetic staff" } });
  const scope = { userId: operator.id, organisationId: org.id, facilityIds: [store.id], unrestrictedFacilities: false };
  const product = await db.product.create({ data: {
    organisationId: org.id, facilityId: store.id, sku: "BOX", name: "Box", category: "Boxes",
    sellingPrice: "22.50", quantityOnHand: 5, quantityReserved: 2,
  } });
  const draft = {
    facilityId: store.id, unitId: unit.id, terminalReference: " tape-00219 ", paidAmount: "22.50",
    items: [{ productId: product.id, quantity: 1, unitPrice: "22.50" }],
  };
  const parse = (overrides: Partial<typeof draft> = {}) => merchandisePosSchema.parse({ ...draft, ...overrides });
  const record = (overrides?: Partial<typeof draft>) => recordMerchandiseSale(scope, parse(overrides));

  assert.equal(merchandisePosSchema.safeParse({ ...draft, terminalReference: "4111-1111-1111-1111" }).success, false);
  assert.equal(merchandisePosSchema.safeParse({ ...draft, items: [...draft.items, ...draft.items] }).success, false);
  assert.equal(merchandisePosSchema.safeParse({ ...draft, unitId: undefined }).success, false);
  await assert.rejects(record({ facilityId: foreignStore.id }), /FACILITY_FORBIDDEN/);
  await assert.rejects(record({ unitId: otherUnit.id }), /MERCHANDISE_POS_UNIT_UNAVAILABLE/);
  await assert.rejects(record({ unitId: combined.id }), /MERCHANDISE_POS_UNIT_UNAVAILABLE/);
  await assert.rejects(record({ paidAmount: "23.00" }), /MERCHANDISE_POS_PRICE_CHANGED/);
  await assert.rejects(record({ items: [{ ...draft.items[0], unitPrice: "20.00" }] }), /MERCHANDISE_POS_PRICE_CHANGED/);

  const [sale, replay] = await Promise.all([record(), record()]);
  assert.equal(sale.id, replay.id);
  const receipt = serializePosSale(sale);
  assert.equal(receipt.terminalReference, "TAPE-00219");
  assert.equal(receipt.total, "22.50");
  assert.equal(receipt.unitNumber, "043");
  assert.equal((await db.merchandisePosSale.findUniqueOrThrow({ where: { id: sale.id } })).unitId, unit.id);
  assert.equal(receipt.items[0].lineTotalZar, "22.50");
  await assert.rejects(record({ unitId: nextUnit.id }), /MERCHANDISE_POS_REFERENCE_USED/);
  await assert.rejects(record({ paidAmount: "45.00", items: [{ ...draft.items[0], quantity: 2 }] }), /MERCHANDISE_POS_REFERENCE_USED/);
  assert.equal(await db.merchandisePosSale.count({ where: { organisationId: org.id } }), 1);
  assert.equal(await db.stockMovement.count({ where: { reference: sale.id, type: "SALE", quantity: -1 } }), 1);
  await db.unit.update({ where: { id: unit.id }, data: { number: "143" } });
  assert.equal((await record()).unitNumber, "043");

  await assert.rejects(db.merchandisePosSale.create({ data: {
    organisationId: org.id, facilityId: store.id, operatorId: operator.id, terminalReference: "NO-UNIT",
    fingerprint: "fixture", total: "22.50", items: [],
  } }), /MerchandisePosSale_requires_unit/);

  const outcomes = await Promise.allSettled(["SLIP-03", "SLIP-04"].map(terminalReference =>
    record({ terminalReference, paidAmount: "45.00", items: [{ ...draft.items[0], quantity: 2 }] })));
  assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 1);
  const failed = outcomes.find(result => result.status === "rejected");
  assert.match(String(failed?.reason), /MERCHANDISE_UNAVAILABLE/);
  const before = await db.product.findUniqueOrThrow({ where: { id: product.id } });
  assert.equal(before.quantityOnHand, 2);
  assert.equal(before.quantityReserved, 2);

  const rollbackProduct = await db.product.create({ data: {
    organisationId: org.id, facilityId: store.id, sku: "TAPE", name: "Tape", category: "Packing",
    sellingPrice: "22.50", quantityOnHand: 2,
  } });
  // Force only the final audit insert to fail for this transaction.
  await db.$executeRawUnsafe('ALTER TABLE "AuditEvent" ADD CONSTRAINT pos_fixture_audit_failure CHECK (false) NOT VALID');
  try {
    await assert.rejects(record({
      terminalReference: "SLIP-05", items: [{ ...draft.items[0], productId: rollbackProduct.id }],
    }));
  } finally {
    await db.$executeRawUnsafe('ALTER TABLE "AuditEvent" DROP CONSTRAINT pos_fixture_audit_failure');
  }
  assert.equal((await db.product.findUniqueOrThrow({ where: { id: rollbackProduct.id } })).quantityOnHand, 2);
  assert.equal(await db.stockMovement.count({ where: { productId: rollbackProduct.id } }), 0);
  assert.equal(await db.merchandisePosSale.count({ where: { organisationId: org.id } }), 2);
  assert.equal(await db.auditEvent.count({ where: { organisationId: org.id, action: "merchandise_pos.recorded" } }), 2);
  const staffDependencies = await db.$transaction(tx => userRemovalDependencies(tx, operator.id));
  assert.ok(staffDependencies.includes("MerchandisePosSale"));

  await db.$executeRaw`INSERT INTO "DeletedStaffIdentity" ("id") VALUES (${prefix})`;
  await assert.rejects(db.merchandisePosSale.update({
    where: { id: sale.id }, data: { items: [{ name: prefix }] },
  }), /deleted staff identity/);
});
