import assert from "node:assert/strict";
import test from "node:test";
import { currentRoleAccess } from "../src/lib/current-role-access.ts";
import { HIKCENTRAL_PHOTO_SEND_PERMISSION, MERCHANDISE_POS_PERMISSION, scopedRolePermissions } from "../src/lib/permissions.ts";
import { canVisit } from "../src/lib/navigation-access.ts";
const assignment = (name: string, facilityId: string | null, permissions: string[] = []) => ({facilityId, role:{name,permissions}});
test("removing owner assignment removes owner bypass immediately", () => {
 assert.equal(currentRoleAccess([assignment("Organisation owner",null)],"billing.manage").allowed,true);
 const demoted=[assignment("Facility manager","a",["units.view"])];
 assert.equal(currentRoleAccess(demoted,"billing.manage").allowed,false);
 assert.equal(currentRoleAccess(demoted).owner,false);
 assert.equal(currentRoleAccess([],"users.manage").allowed,false);
});
test("facility owner-like names and unrelated assignments do not widen permission scope", () => {
 assert.equal(currentRoleAccess([assignment("Organisation owner","a")],"billing.manage").allowed,false);
 const roles=[assignment("Manager","a",["units.view"]),assignment("Finance","b",["billing.manage"])];
 assert.equal(currentRoleAccess(roles,"billing.manage","a").allowed,false);
 assert.deepEqual(currentRoleAccess(roles,"billing.manage").allowedFacilityIds,["b"]);
 assert.equal(currentRoleAccess(roles,"units.update","a").allowed,false);
});
test("explicit organisation-wide and scoped wildcard grants retain their intended scope", () => {
 assert.equal(currentRoleAccess([assignment("Finance",null,["billing.*"])],"billing.manage","a").allowedFacilityIds,null);
 assert.deepEqual(currentRoleAccess([assignment("Viewer","a",["*.view"])],"units.view").allowedFacilityIds,["a"]);
 assert.equal(currentRoleAccess([assignment("Viewer","a",["*.view"])],"units.delete").allowed,false);
});

test("personal export requires owner or exact explicit grant and retains facility scope", () => {
  assert.equal(currentRoleAccess([assignment("Manager",null,["*","data.*","reports.*"])],"data.personal_export").allowed,false);
  assert.equal(currentRoleAccess([assignment("Organisation owner",null)],"data.personal_export").allowed,true);
  const delegated = [assignment("Custom access · test","a",["data.personal_export"])];
  assert.deepEqual(currentRoleAccess(delegated,"data.personal_export").allowedFacilityIds,["a"]);
  assert.equal(currentRoleAccess(delegated,"data.personal_export","b").allowed,false);
  assert.equal(currentRoleAccess([],"data.personal_export").allowed,false);
});

test("standalone POS delegates only to assigned stores and preserves existing manager access", () => {
  const operator = assignment("Customer service operator", "a", [MERCHANDISE_POS_PERMISSION, "operations.manage"]);
  const unscoped = assignment("Customer service operator", null, [MERCHANDISE_POS_PERMISSION, "operations.manage"]);
  const unrelated = assignment("Sales / leasing", "b", ["operations.manage"]);
  const manager = assignment("Facility manager", "b", ["inventory.*"]);
  assert.deepEqual(currentRoleAccess([operator, unrelated, unscoped], MERCHANDISE_POS_PERMISSION).allowedFacilityIds, ["a"]);
  assert.equal(currentRoleAccess([operator, unrelated], MERCHANDISE_POS_PERMISSION, "b").allowed, false);
  assert.equal(currentRoleAccess([unscoped], MERCHANDISE_POS_PERMISSION).allowed, false);
  assert.equal(currentRoleAccess([operator], "inventory.manage").allowed, false);
  assert.equal(currentRoleAccess([operator], "payments.manage").allowed, false);
  assert.deepEqual(currentRoleAccess([manager], MERCHANDISE_POS_PERMISSION).allowedFacilityIds, ["b"]);
  assert.equal(currentRoleAccess([assignment("Read only", "a", ["*.view"])], MERCHANDISE_POS_PERMISSION).allowed, false);
  assert.equal(currentRoleAccess([assignment("Organisation owner", null)], MERCHANDISE_POS_PERMISSION).allowed, true);
  assert.equal(canVisit("/pos/merchandise", { owner: false, permissions: scopedRolePermissions(operator) }), true);
  assert.equal(canVisit("/pos/merchandise", { owner: false, permissions: scopedRolePermissions(unscoped) }), false);
});

test("HikCentral photo sending requires an explicit store assignment", () => {
  const photoReviewer = assignment("Facility manager", "midpoint", [HIKCENTRAL_PHOTO_SEND_PERMISSION, "access.manage"]);
  const unrelated = assignment("Facility manager", "other", ["access.manage", "access.*"]);
  const unscoped = assignment("Custom access", null, [HIKCENTRAL_PHOTO_SEND_PERMISSION]);
  const roles = [photoReviewer, unrelated, unscoped];
  assert.deepEqual(currentRoleAccess(roles, HIKCENTRAL_PHOTO_SEND_PERMISSION).allowedFacilityIds, ["midpoint"]);
  assert.equal(currentRoleAccess(roles, HIKCENTRAL_PHOTO_SEND_PERMISSION, "other").allowed, false);
  assert.equal(currentRoleAccess(roles, "integrations.manage").allowed, false);
});
