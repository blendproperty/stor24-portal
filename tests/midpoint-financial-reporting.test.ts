import assert from "node:assert/strict";
import test from "node:test";
import { currentRoleAccess } from "../src/lib/current-role-access";
import {
  MIDPOINT_FINANCIAL_REPORTING_PERMISSIONS,
  MIDPOINT_FINANCIAL_REPORTING_ROLE,
  validMidpointFinancialReportingScope,
} from "../src/lib/midpoint-financial-reporting";

const midpoint = { name: "Store 1 - Midpoint", active: true };
const permissions = [...MIDPOINT_FINANCIAL_REPORTING_PERMISSIONS];

test("financial reporting invitations require the active Midpoint store and exact read permissions", () => {
  assert.equal(validMidpointFinancialReportingScope(permissions, midpoint), true);
  assert.equal(validMidpointFinancialReportingScope(permissions, null), false);
  assert.equal(validMidpointFinancialReportingScope(permissions, { ...midpoint, active: false }), false);
  assert.equal(validMidpointFinancialReportingScope(permissions, { ...midpoint, name: "Store 2 - Melrose" }), false);
  assert.equal(validMidpointFinancialReportingScope(undefined, midpoint), false);
  assert.equal(validMidpointFinancialReportingScope(["reports.financial", "reports.export", "payments.manage"], midpoint), false);
});

test("Midpoint reporting can view and export reports without financial posting or another store", () => {
  const assignments = [{ facilityId: "midpoint", role: { name: MIDPOINT_FINANCIAL_REPORTING_ROLE, permissions } }];
  for (const permission of ["reports.financial", "reports.export", "collections.view"]) {
    assert.equal(currentRoleAccess(assignments, permission, "midpoint").allowed, true);
    assert.equal(currentRoleAccess(assignments, permission, "melrose").allowed, false);
    assert.deepEqual(currentRoleAccess(assignments, permission).allowedFacilityIds, ["midpoint"]);
  }
  for (const permission of ["payments.manage", "ledger.view", "adjustments.manage", "collections.manage", "reports.schedule", "data.personal_export"]) {
    assert.equal(currentRoleAccess(assignments, permission, "midpoint").allowed, false);
  }
});
