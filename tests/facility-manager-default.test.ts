import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { currentRoleAccess } from "../src/lib/current-role-access";
import { securityPermissionKeys } from "../src/lib/security-permissions";

test("facility manager benchmark matches the migration and stays within its assigned store", () => {
  const source = readFileSync("src/lib/invitation-service.ts", "utf8");
  const migration = readFileSync("prisma/migrations/20261202170000_facility_manager_benchmark/migration.sql", "utf8");
  const list = source.match(/const facilityManagerPermissions = \[([^\]]+)\]/)?.[1];
  assert.ok(list);
  assert.match(source, /name: "Facility manager", permissions: facilityManagerPermissions/);
  const grants = [...list.matchAll(/"([^"]+)"/g)].map(item => item[1]);
  const sql = migration.match(/manager_permissions text\[\] := ARRAY\[([^\]]+)\]/)?.[1];
  assert.ok(sql);
  assert.deepEqual([...sql.matchAll(/'([^']+)'/g)].map(item => item[1]), grants);
  assert.equal(grants.length, 71);
  assert.equal(new Set(grants).size, 71);
  const known = new Set<string>(securityPermissionKeys);
  assert.ok(grants.every(grant => known.has(grant)));

  const assignment = [{ facilityId: "midpoint", role: { name: "Facility manager", permissions: grants } }];
  for (const permission of ["operations.manage", "billing.manage", "billing.schedule.manage", "ledger.view", "reservation_prices.approve", "reports.financial", "payments.manage", "collections.manage", "identity.review", "access.manage", "merchandise.pos"]) {
    assert.equal(currentRoleAccess(assignment, permission, "midpoint").allowed, true);
    assert.equal(currentRoleAccess(assignment, permission, "other").allowed, false);
  }
  for (const permission of ["configuration.manage", "users.manage", "data.personal_export", "mri.manage", "integrations.manage"]) {
    assert.equal(currentRoleAccess(assignment, permission, "midpoint").allowed, false, permission);
  }
});
