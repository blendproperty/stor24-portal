import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import type { getWarehouseDashboard } from "../src/lib/warehouse-dashboard-service";

test("warehouse reads stay inside Midpoint and require an operations grant for that facility", async () => {
  const result = await build({
    entryPoints: ["src/lib/warehouse-dashboard-service.ts"], bundle: true, write: false, platform: "node", format: "cjs",
    plugins: [{
      name: "warehouse-fixture",
      setup(api) {
        api.onResolve({ filter: /^@\/lib\/(db|auth-guards)$/ }, args => ({ path: args.path, namespace: "fixture" }));
        api.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: args.path.endsWith("/db") ?
          "export const db = fixture;" : "export const requirePermission = null; export const requireSession = null;" }));
      },
    }],
  });

  const calls: { table: string; args: { where: unknown } }[] = [];
  const now = new Date("2026-12-11T08:00:00Z");
  const query = (table: string, rows: unknown) => async (args: { where: unknown }) => {
    calls.push({ table, args });
    return rows;
  };
  const fixture = {
    facility: { findFirst: query("facility", { id: "midpoint-fixture", name: "Midpoint" }) },
    unit: { findMany: query("unit", [{
      status: "OCCUPIED", combinedIntoUnitId: null, unitType: { areaSqMetres: "14", facilityId: "midpoint-fixture" },
      occupancies: [{ tenancy: { id: "lease-a", facilityId: "midpoint-fixture", status: "ACTIVE" } }],
    }]) },
    auditEvent: { findMany: query("auditEvent", [{ entityId: "lease-a", occurredAt: now, after: {} }]) },
    tenancy: { findMany: query("tenancy", [{
      id: "lease-a", account: { currency: "ZAR" },
      occupancies: [{ monthlyRate: "500", status: "MOVED_OUT", unit: { facilityId: "midpoint-fixture" } }],
    }]) },
    $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
  };

  const bundled = { exports: {} as { getWarehouseDashboard: typeof getWarehouseDashboard } };
  new Function("module", "exports", "fixture", result.outputFiles[0].text)(bundled, bundled.exports, fixture);
  const get = bundled.exports.getWarehouseDashboard;
  const scope = { organisationId: "org-a", userId: "staff", facilityIds: ["midpoint-fixture"], unrestrictedFacilities: false };
  assert.equal(await get(scope, id => id === "other-facility", {}, now), null);
  assert.deepEqual(calls.map(call => call.table), ["facility"]);
  assert.deepEqual(calls[0].args.where, { organisationId: "org-a", id: { in: ["midpoint-fixture"] }, active: true, publicSlug: "midpoint" });

  const metrics = await get(scope, id => id === "midpoint-fixture", {}, now);
  assert.equal(metrics?.area.remaining, 5286);
  assert.equal(metrics?.rent.amount, 500);
  assert.deepEqual(calls.find(call => call.table === "unit")?.args.where, { facilityId: "midpoint-fixture" });
  assert.deepEqual(calls.find(call => call.table === "auditEvent")?.args.where, {
    organisationId: "org-a", facilityId: "midpoint-fixture", entityType: "Tenancy", action: "tenancy.key_handover_confirmed", occurredAt: { lte: now },
  });
  assert.deepEqual(calls.find(call => call.table === "tenancy")?.args.where, {
    id: { in: ["lease-a"] }, facilityId: "midpoint-fixture", status: { in: ["ACTIVE", "NOTICE_GIVEN", "CLOSED"] },
    documents: { some: { type: "LEASE_AGREEMENT", status: "SIGNED", signedAt: { lte: now } } },
  });
});
