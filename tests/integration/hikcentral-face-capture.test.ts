import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { db } from "../../src/lib/db";
import { captureHikCentralFaceHandoff, decideHikCentralFace, emailHikCentralFaceHandoff, hikCentralCustomerCode, hikCentralFaceHandoff, issueHikCentralFaceHandoff, previewHikCentralFace, expireHikCentralFaceCaptures } from "../../src/lib/hikcentral-face-capture";
import { loadHikCentralRuntimeConfiguration, saveHikCentralMapping } from "../../src/lib/integrations/hikcentral-configuration";
import { reconcileDeletedHikCentralPerson } from "../../src/lib/hikcentral-person-link";
import { encryptIntegrationSecret } from "../../src/lib/integrations/integration-secret-vault";
import { approveCustomerFaceAccessRestoration, approveCustomerFaceVisit, confirmHikCentralSiteEmpty, customerFaceAccessReadiness, hikCentralSiteClearance, processHikCentralAccessLocks, reconcileCustomerFaceAccess, revokeCustomerFaceVisit, setCustomerFaceManualLock } from "../../src/lib/hikcentral-customer-access";
import { MIDPOINT_NON_TENANT_DOORS, STOR24_FACE_DOORS } from "../../src/lib/integrations/hikcentral-door-scope";
import { disableHikCentralLockPolicy, hikCentralLockPolicy, saveHikCentralLockPolicy } from "../../src/lib/hikcentral-lock-policy";
import { addCompanyFacePerson } from "../../src/lib/company-face-people";
import { requireLeasingCustomer } from "../../src/lib/leasing-customer-scope";
import { customerHistory } from "../../src/lib/customer-history-service";
import { buildCustomerHistoryExport, hydrateCustomerHistoryMessages } from "../../src/lib/customer-history-export";

test("customer-scoped Counter face capture needs consent and review before one provider update", async () => {
  assert.equal(process.env.MERCHANDISE_DB_TEST, "isolated-ci");
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL!).hostname));
  const previousKey = process.env.INTEGRATION_CONFIG_ENCRYPTION_KEY, previousFetch = globalThis.fetch;
  const previousTwilio = [process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN, process.env.TWILIO_SMS_FROM, process.env.AUTH_SECRET];
  process.env.INTEGRATION_CONFIG_ENCRYPTION_KEY = "isolated-hikcentral-face-test-encryption-key";
  const key = randomUUID();
  try {
    const org = await db.organisation.create({ data: { name: "Synthetic HikCentral", slug: key } });
    const facility = await db.facility.create({ data: { organisationId: org.id, name: "Synthetic facility", code: key } });
    const staff = await db.user.create({ data: { organisationId: org.id, name: "Synthetic operator", email: `${key}@example.invalid` } });
    const role = await db.role.create({ data: { organisationId: org.id, name: "Organisation owner", permissions: ["access.manage", "integrations.manage"] } });
    await db.roleAssignment.create({ data: { userId: staff.id, roleId: role.id } });
    const customer = await db.customer.create({ data: { organisationId: org.id, firstName: "Brett", lastName: "Dovey" } });
    await db.integrationIdentityLink.create({ data: { organisationId: org.id, customerId: customer.id, hikCentralPersonId: "1150", status: "ACTIVE", linkedAt: new Date() } });
    await db.facialPhotoControl.create({ data: { organisationId: org.id, controllerUserId: staff.id, enabled: true } });
    await db.facialPhotoMaintenance.upsert({ where: { id: "expiry" }, create: { id: "expiry", completedAt: new Date() }, update: { completedAt: new Date() } });
    const credentials = { endpoint: "https://hikcentral.example.invalid", userId: "admin", appKeyEncrypted: encryptIntegrationSecret("synthetic-key"), appSecretEncrypted: encryptIntegrationSecret("synthetic-secret") };
    await db.integrationConnection.create({ data: { organisationId: org.id, category: "ACCESS_CONTROL", provider: "HIKCENTRAL", status: "CONFIGURED", config: credentials } });
    await assert.rejects(loadHikCentralRuntimeConfiguration(org.id, facility.id), /CONFIG_REQUIRED:HIKCENTRAL_FACILITY_MAPPING/);
    assert.deepEqual((await loadHikCentralRuntimeConfiguration(org.id)).facilities, {});
    const scope = { organisationId: org.id, userId: staff.id, facilityIds: [], unrestrictedFacilities: true };
    const calls: string[] = [];
    let failNextFaceUpdate = false;
    globalThis.fetch = (async (url, init) => {
      const path = String(url);
      calls.push(path);
      if (path.endsWith("/person/personId/personInfo")) {
        assert.deepEqual(JSON.parse(String(init?.body)), { personId: "1150" });
        return Response.json({ code: "0", data: { personId: "1150", personCode: "5118710783", personGivenName: "Brett", personFamilyName: "Dovey" } });
      }
      assert.match(path, /\/person\/face\/update$/);
      const body = JSON.parse(String(init?.body));
      assert.equal(body.personId, "1150");
      assert.ok(Buffer.from(body.faceData, "base64").subarray(0, 2).equals(Buffer.from([0xff, 0xd8])));
      if (failNextFaceUpdate) return Response.json({ code: "1028", msg: "Synthetic uncertain provider result" });
      return Response.json({ code: "0", data: "" });
    }) as typeof fetch;
    const prepared = await issueHikCentralFaceHandoff(scope, { customerId: customer.id, facilityId: facility.id, version: 0 });
    assert.ok(new Date(prepared.expiresAt).getTime() - Date.now() > 19 * 60_000);
    const details = await hikCentralFaceHandoff(prepared.token);
    assert.equal(details.purpose, "hikcentral"); assert.equal(details.unitNumber, "");
    const bytes = await sharp({ create: { width: 200, height: 200, channels: 3, background: "#777777" } }).jpeg().toBuffer();
    const image = new File([new Uint8Array(bytes)], "synthetic.jpg", { type: "image/jpeg" });
    await assert.rejects(captureHikCentralFaceHandoff(prepared.token, { policyHash: details.policyHash, consent: false, image }), /PHOTO_CONSENT_REQUIRED/);
    await captureHikCentralFaceHandoff(prepared.token, { policyHash: details.policyHash, consent: true, image });
    await assert.rejects(hikCentralFaceHandoff(prepared.token), /PHOTO_CHANGED/);
    const photo = await db.hikCentralFaceCapture.findUniqueOrThrow({ where: { customerId: customer.id } });
    assert.equal(photo.status, "WAITING_REVIEW"); assert.ok(photo.encryptedImage); assert.ok(!photo.encryptedImage.includes("/9j/"));
    await assert.rejects(decideHikCentralFace(scope, photo.id, photo.version, "SEND"), /PHOTO_PREVIEW_REQUIRED/);
    const preview = await previewHikCentralFace(scope, photo.id, photo.version); assert.ok(preview.length); preview.fill(0);
    assert.deepEqual(await decideHikCentralFace(scope, photo.id, photo.version, "SEND"), { status: "PROVIDER_ACCEPTED" });
    const saved = await db.hikCentralFaceCapture.findUniqueOrThrow({ where: { customerId: customer.id } });
    assert.equal(saved.encryptedImage, null); assert.ok(saved.providerAcceptedAt);
    assert.equal(calls.filter(path => path.endsWith("/person/face/update")).length, 1);
    await assert.rejects(decideHikCentralFace(scope, photo.id, photo.version, "SEND"), /PHOTO_CHANGED/);
    const replacement = await issueHikCentralFaceHandoff(scope, { customerId: customer.id, facilityId: facility.id, version: saved.version });
    const replacementDetails = await hikCentralFaceHandoff(replacement.token);
    await captureHikCentralFaceHandoff(replacement.token, { policyHash: replacementDetails.policyHash, consent: true, image });
    const replacementPhoto = await db.hikCentralFaceCapture.findUniqueOrThrow({ where: { customerId: customer.id } });
    (await previewHikCentralFace(scope, replacementPhoto.id, replacementPhoto.version)).fill(0);
    failNextFaceUpdate = true;
    assert.deepEqual(await decideHikCentralFace(scope, replacementPhoto.id, replacementPhoto.version, "SEND"), { status: "PROVIDER_UNCERTAIN" });
    assert.equal(calls.filter(path => path.endsWith("/person/face/update")).length, 2);
    assert.ok((await db.hikCentralFaceCapture.findUniqueOrThrow({ where: { id: photo.id } })).encryptedImage);
    await assert.rejects(issueHikCentralFaceHandoff(scope, { customerId: customer.id, facilityId: facility.id, version: replacementPhoto.version }), /PHOTO_CHANGED/);
    await db.hikCentralFaceCapture.update({ where: { id: photo.id }, data: { expiresAt: new Date(0) } });
    await expireHikCentralFaceCaptures();
    assert.equal((await db.hikCentralFaceCapture.findUniqueOrThrow({ where: { id: photo.id } })).encryptedImage, null);

    const newcomer = await db.customer.create({ data: { organisationId: org.id, firstName: "Jane", lastName: "Tester" } });
    const personCode = hikCentralCustomerCode(org.id, newcomer.id);
    assert.match(personCode, /^S24[A-Z0-9]{13}$/);
    let created = false;
    const newPersonCalls: string[] = [];
    const members = new Set<string>();
    const writes: string[] = [], smsWrites: string[] = [];
    globalThis.fetch = (async (url, init) => {
      const path = String(url);
      newPersonCalls.push(path);
      const groupBody = JSON.parse(String(init?.body));
      if (path.endsWith("/privilege/group")) return Response.json({ code: "0", data: { list: [
        { privilegeGroupId: "12", privilegeGroupName: "Block24", ElementList: [1239, 1244, 1249].map(ID => ({ Element: { ID } })) },
        { privilegeGroupId: "7", privilegeGroupName: "DRIVERS", ElementList: MIDPOINT_NON_TENANT_DOORS.map(ID => ({ Element: { ID } })) },
      ] } });
      if (path.endsWith("/person/personId/personInfo")) return Response.json({ code: "0", data: { personId: "2001", personCode, personGivenName: "Jane", personFamilyName: "Tester" } });
      if (path.endsWith("/privilege/group/single/personList")) return Response.json({ code: "0", data: { list: members.has(groupBody.privilegeGroupId) ? [{ id: "2001" }] : [] } });
      if (path.endsWith("/privilege/group/single/addPersons")) { writes.push(`add:${groupBody.privilegeGroupId}`); members.add(groupBody.privilegeGroupId); return Response.json({ code: "0", data: "" }); }
      if (path.endsWith("/person/advance/personList")) return Response.json({ code: "0", data: { total: 1, list: [{ personId: "other-jane", personGivenName: "Jane", personFamilyName: "Tester" }] } });
      if (path.endsWith("/org/orgList")) return Response.json({ code: "0", data: { list: [{ orgIndexCode: "97", orgName: "STOR24", parentOrgIndexCode: "1" }] } });
      if (path.endsWith("/person/personCode/personInfo")) return created
        ? Response.json({ code: "0", data: { personId: "2001", personCode, orgIndexCode: "97", personGivenName: "Jane", personFamilyName: "Tester" } })
        : Response.json({ code: "128", msg: "The request resource does not exist" });
      assert.match(path, /\/person\/single\/add$/);
      const body = JSON.parse(String(init?.body));
      assert.equal(body.personCode, personCode);
      assert.equal(body.orgIndexCode, "97");
      assert.equal(body.personGivenName, "Jane");
      assert.equal(body.personFamilyName, "Tester");
      assert.ok(Buffer.from(body.faces[0].faceData, "base64").subarray(0, 2).equals(Buffer.from([0xff, 0xd8])));
      created = true;
      return Response.json({ code: "0", data: "2001" });
    }) as typeof fetch;
    await db.integrationConnection.create({ data: { organisationId: org.id, facilityId: facility.id, category: "ACCESS_CONTROL", provider: "HIKCENTRAL", status: "CONFIGURED", config: { organisationIndexCode: "97", doorIndexCodes: STOR24_FACE_DOORS, accessLevelIds: ["12", "7"], nightlyClearanceRequired: true } } });
    await issueHikCentralFaceHandoff(scope, { customerId: newcomer.id, facilityId: facility.id, version: 0 });
    await assert.rejects(issueHikCentralFaceHandoff({ ...scope, unrestrictedFacilities: false, facilityIds: [facility.id] }, { customerId: newcomer.id, facilityId: facility.id, version: 0, syntheticTest: true, syntheticTestReason: "Automatic virtual lead test" }), /HIKCENTRAL_TEST_GRANT_NOT_READY/);
    const newHandoff = await issueHikCentralFaceHandoff(scope, { customerId: newcomer.id, facilityId: facility.id, version: 0, syntheticTest: true, syntheticTestReason: "Automatic virtual lead test" });
    assert.equal(newPersonCalls.filter(path => path.endsWith("/person/personCode/personInfo")).length, 0);
    await db.customer.update({ where: { id: newcomer.id }, data: { firstName: "Changed" } });
    await assert.rejects(hikCentralFaceHandoff(newHandoff.token), /PHOTO_CHANGED/);
    await db.customer.update({ where: { id: newcomer.id }, data: { firstName: "Jane" } });
    const newDetails = await hikCentralFaceHandoff(newHandoff.token);
    assert.match(newDetails.notice, /create your person record/);
    assert.match(newDetails.consentLabel, /fictional photograph/);
    await captureHikCentralFaceHandoff(newHandoff.token, { policyHash: newDetails.policyHash, consent: true, image });
    const newPhoto = await db.hikCentralFaceCapture.findUniqueOrThrow({ where: { customerId: newcomer.id } });
    assert.equal(newPhoto.personId, null);
    assert.match(newPhoto.consentNotice, /Automatic virtual lead test/);
    assert.equal(await db.integrationIdentityLink.findUnique({ where: { customerId: newcomer.id } }), null);
    (await previewHikCentralFace(scope, newPhoto.id, newPhoto.version)).fill(0);
    await db.customer.update({ where: { id: newcomer.id }, data: { lastName: "Changed" } });
    await assert.rejects(decideHikCentralFace(scope, newPhoto.id, newPhoto.version, "SEND"), /PHOTO_CHANGED/);
    assert.equal(newPersonCalls.filter(path => path.endsWith("/person/single/add")).length, 0);
    await db.customer.update({ where: { id: newcomer.id }, data: { lastName: "Tester" } });
    assert.deepEqual(await decideHikCentralFace(scope, newPhoto.id, newPhoto.version, "SEND"), { status: "PROVIDER_ACCEPTED", accessStatus: "GRANTED" });
    assert.equal(newPersonCalls.filter(path => path.endsWith("/person/advance/personList")).length, 0);
    const linked = await db.integrationIdentityLink.findUniqueOrThrow({ where: { customerId: newcomer.id } });
    assert.equal(linked.hikCentralPersonId, "2001");
    assert.equal(linked.status, "ACTIVE");
    const stored = await db.hikCentralFaceCapture.findUniqueOrThrow({ where: { customerId: newcomer.id } });
    assert.equal(stored.personId, "2001");
    assert.equal(stored.encryptedImage, null);
    assert.equal(newPersonCalls.filter(path => path.endsWith("/person/single/add")).length, 1);
    assert.deepEqual(writes, ["add:12", "add:7"]);
    await db.hikCentralFaceCapture.update({ where: { id: stored.id }, data: { providerAcceptedAt: new Date(Date.now() - 3 * 60 * 60_000) } });
    await assert.rejects(approveCustomerFaceVisit(scope, newcomer.id, facility.id, false), /HIKCENTRAL_VISIT_NOT_READY/);
    await assert.rejects(approveCustomerFaceVisit(scope, newcomer.id, facility.id, false, { expectedPersonId: "wrong", reason: "Provider assignment pilot" }), /HIKCENTRAL_TEST_GRANT_NOT_READY/);
    assert.equal((await customerFaceAccessReadiness(scope, newcomer.id, facility.id, new Date("2027-11-19T12:00:00Z"))).syntheticTestActive, true);
    assert.equal((await db.hikCentralAccessApproval.findUniqueOrThrow({ where: { customerId_facilityId: { customerId: newcomer.id, facilityId: facility.id } } })).reason, "Synthetic API assignment test: Automatic virtual lead test");
    assert.deepEqual(writes, ["add:12", "add:7"]);
    assert.equal((await processHikCentralAccessLocks(new Date("2027-11-19T17:01:00Z"))).revoked, 0);
    assert.deepEqual(writes, ["add:12", "add:7"]);

    const unitType = await db.unitType.create({ data: { facilityId: facility.id, name: "Synthetic unit", features: [] } });
    async function activeUnit(number: string) {
      const unit = await db.unit.create({ data: { facilityId: facility.id, unitTypeId: unitType.id, number, monthlyRate: 100 } });
      const account = await db.account.create({ data: { customerId: newcomer.id, accountNumber: `${key}-${number}` } });
      const tenancy = await db.tenancy.create({ data: { facilityId: facility.id, customerId: newcomer.id, accountId: account.id, status: "ACTIVE", paymentMethod: "EFT", startDate: new Date("2026-11-01"), occupancies: { create: { unitId: unit.id, status: "ACTIVE", startDate: new Date("2026-11-01"), monthlyRate: 100 } } } });
      await db.auditEvent.create({ data: { organisationId: org.id, facilityId: facility.id, actorId: staff.id, action: "tenancy.key_handover_confirmed", entityType: "Tenancy", entityId: tenancy.id } });
      return tenancy;
    }
    globalThis.fetch = (async (url, init) => {
      const path = String(url);
      if (path.startsWith("https://api.twilio.com/")) { smsWrites.push(String(init?.body)); return Response.json({ sid: `SM${smsWrites.length}` }); }
      const body = JSON.parse(String(init?.body));
      if (path.endsWith("/privilege/group")) return Response.json({ code: "0", data: { list: [
        { privilegeGroupId: "12", privilegeGroupName: "Block24", ElementList: [1239, 1244, 1249].map(ID => ({ Element: { ID } })) },
        { privilegeGroupId: "7", privilegeGroupName: "DRIVERS", ElementList: MIDPOINT_NON_TENANT_DOORS.map(ID => ({ Element: { ID } })) },
      ] } });
      if (path.endsWith("/person/personId/personInfo")) return Response.json({ code: "0", data: { personId: "2001", personCode, personGivenName: "Jane", personFamilyName: "Tester" } });
      if (path.endsWith("/privilege/group/single/personList")) return Response.json({ code: "0", data: { list: members.has(body.privilegeGroupId) ? [{ id: "2001" }] : [] } });
      if (path.endsWith("/privilege/group/single/addPersons")) { writes.push(`add:${body.privilegeGroupId}`); members.add(body.privilegeGroupId); return Response.json({ code: "0", data: "" }); }
      if (path.endsWith("/privilege/group/single/deletePersons")) { writes.push(`delete:${body.privilegeGroupId}`); members.delete(body.privilegeGroupId); return Response.json({ code: "0", data: "" }); }
      throw Error(`Unexpected HikCentral call ${path}`);
    }) as typeof fetch;
    assert.equal((await reconcileCustomerFaceAccess(scope, newcomer.id, facility.id)).status, "GRANTED");
    assert.deepEqual(writes, ["add:12", "add:7"]);
    const day = new Date("2026-11-19T10:00:00Z"), night = new Date("2026-11-19T17:01:00Z");
    assert.equal((await revokeCustomerFaceVisit(scope, newcomer.id, facility.id, day)).status, "DEFERRED");
    assert.deepEqual(writes, ["add:12", "add:7"]);
    assert.equal((await confirmHikCentralSiteEmpty(scope, facility.id, day).then(() => "allowed", () => "closed")), "closed");
    assert.equal((await confirmHikCentralSiteEmpty(scope, facility.id, night)).confirmed, true);
    assert.equal((await hikCentralSiteClearance(scope, facility.id, new Date(night.getTime() + 11 * 60_000))).confirmed, false);
    assert.equal((await reconcileCustomerFaceAccess(scope, newcomer.id, facility.id, night)).status, "REVOKED");
    assert.deepEqual(writes.slice(0, 2), ["add:12", "add:7"]);
    assert.deepEqual(writes.slice(2).sort(), ["delete:12", "delete:7"].sort());
    const firstTenancy = await activeUnit("one");
    const company = await db.customer.create({ data: { organisationId: org.id, type: "BUSINESS", companyName: "Synthetic company" } });
    await db.lead.create({ data: { facilityId: facility.id, customerId: company.id, source: "STAFF" } });
    await assert.rejects(addCompanyFacePerson(scope, { companyId: company.id, firstName: "Alice", lastName: "Agent", authorised: false }), /COMPANY_PERSON_INVALID/);
    const companyPerson = await addCompanyFacePerson(scope, { companyId: company.id, firstName: "Alice", lastName: "Agent", authorised: true });
    assert.equal((await requireLeasingCustomer({ ...scope, unrestrictedFacilities: false, facilityIds: [facility.id] }, companyPerson.customerId)).accessCompanyId, company.id);
    const otherFacility = await db.facility.create({ data: { organisationId: org.id, name: "Unrelated facility", code: `${key}-other` } });
    assert.ok((await customerFaceAccessReadiness(scope, companyPerson.customerId, otherFacility.id)).blockers.includes("Company is not linked to this facility"));
    await assert.rejects(issueHikCentralFaceHandoff(scope, { customerId: companyPerson.customerId, facilityId: otherFacility.id, version: 0 }), /FACILITY_FORBIDDEN/);
    const companyUnit = await db.unit.create({ data: { facilityId: facility.id, unitTypeId: unitType.id, number: "company", monthlyRate: 100 } });
    const companyAccount = await db.account.create({ data: { customerId: company.id, accountNumber: `${key}-company` } });
    const companyTenancy = await db.tenancy.create({ data: { facilityId: facility.id, customerId: company.id, accountId: companyAccount.id, status: "ACTIVE", paymentMethod: "EFT", startDate: new Date("2026-11-01"), occupancies: { create: { unitId: companyUnit.id, status: "ACTIVE", startDate: new Date("2026-11-01"), monthlyRate: 100 } } } });
    await db.auditEvent.create({ data: { organisationId: org.id, facilityId: facility.id, actorId: staff.id, action: "tenancy.key_handover_confirmed", entityType: "Tenancy", entityId: companyTenancy.id } });
    assert.ok(!(await customerFaceAccessReadiness(scope, companyPerson.customerId, facility.id)).blockers.includes("No active handed-over tenancy or current manager-approved visit"));
    assert.equal((await reconcileCustomerFaceAccess(scope, newcomer.id, facility.id)).status, "GRANTED");
    assert.deepEqual(writes.slice(-2), ["add:12", "add:7"]);
    await assert.rejects(saveHikCentralMapping(scope, { facilityId: facility.id, organisationIndexCode: "97", doorIndexCodes: [...STOR24_FACE_DOORS].reverse(), accessLevelIds: ["12", "7"], nightlyClearanceRequired: true }), /HIKCENTRAL_ACTIVE_GRANTS_REVIEW_REQUIRED/);
    assert.equal((await reconcileCustomerFaceAccess(scope, newcomer.id, facility.id)).status, "GRANTED");
    assert.equal(writes.length, 6);
    const secondTenancy = await activeUnit("two");
    await db.tenancy.update({ where: { id: firstTenancy.id }, data: { status: "CLOSED" } });
    assert.equal((await reconcileCustomerFaceAccess(scope, newcomer.id, facility.id)).status, "GRANTED");
    assert.equal(writes.length, 6);
    await db.collectionCase.create({ data: { accountId: secondTenancy.accountId, terms: { dueDays: 0, allocation: "OLDEST_DUE_FIRST", approvalReference: "Synthetic approved terms", overrides: [] } } });
    const charge = await db.ledgerEntry.create({ data: { accountId: secondTenancy.accountId, type: "CHARGE", amount: 100, description: "Synthetic rent", effectiveAt: new Date("2026-10-01") } });
    await db.account.update({ where: { id: secondTenancy.accountId }, data: { balance: 100 } });
    assert.equal((await processHikCentralAccessLocks(night)).locked, 0);
    await assert.rejects(saveHikCentralLockPolicy({ ...scope, unrestrictedFacilities: false, facilityIds: [facility.id] }, { facilityId: facility.id, approvalReference: "Synthetic legal approval", warningText: "Synthetic warning for account {account}: face entry may stop after {lockDate} if payment remains overdue.", lockedText: "Synthetic account {account} face entry is locked; please contact STOR24 about payment.", noticeHours: 1 }), /FORBIDDEN/);
    await saveHikCentralLockPolicy(scope, { facilityId: facility.id, approvalReference: "Synthetic legal approval", warningText: "Synthetic warning for account {account}: face entry may stop after {lockDate} if payment remains overdue.", lockedText: "Synthetic account {account} face entry is locked; please contact STOR24 about payment.", noticeHours: 1 });
    process.env.TWILIO_ACCOUNT_SID = "ACsynthetic"; process.env.TWILIO_AUTH_TOKEN = "synthetic-test-token"; process.env.TWILIO_SMS_FROM = "+27110000000"; process.env.AUTH_SECRET = "synthetic-dlp-key-for-isolated-testing";
    await db.customer.update({ where: { id: newcomer.id }, data: { phone: "+27820000000", phoneVerifiedAt: new Date() } });
    assert.equal((await processHikCentralAccessLocks(night)).locked, 0);
    assert.equal(smsWrites.length, 1);
    assert.equal((await processHikCentralAccessLocks(night)).locked, 0);
    assert.equal(smsWrites.length, 1);
    const warning = await db.communicationLog.findFirstOrThrow({ where: { customerId: newcomer.id, messageType: "FACE_ACCESS_LOCK_WARNING" } });
    assert.equal((warning.metadata as { sourceChargeId?: string }).sourceChargeId, charge.id);
    assert.equal(warning.deliveredAt, null);
    await db.communicationLog.update({ where: { id: warning.id }, data: { deliveredAt: new Date("2026-11-19T16:00:00Z") } });
    await saveHikCentralLockPolicy(scope, { facilityId: facility.id, approvalReference: "Synthetic legal approval", warningText: "Changed warning for account {account}: face entry may stop after {lockDate} if payment remains overdue.", lockedText: "Synthetic account {account} face entry is locked; please contact STOR24 about payment.", noticeHours: 1 });
    assert.equal((await customerFaceAccessReadiness(scope, newcomer.id, facility.id, night)).arrearsNoticePending, true);
    await saveHikCentralLockPolicy(scope, { facilityId: facility.id, approvalReference: "Synthetic legal approval", warningText: "Synthetic warning for account {account}: face entry may stop after {lockDate} if payment remains overdue.", lockedText: "Synthetic account {account} face entry is locked; please contact STOR24 about payment.", noticeHours: 1 });
    assert.equal((await processHikCentralAccessLocks(day)).locked, 0);
    assert.deepEqual(writes.slice(-2), ["add:12", "add:7"]);
    assert.equal((await processHikCentralAccessLocks(night)).locked, 1);
    assert.deepEqual(writes.slice(-2).sort(), ["delete:12", "delete:7"].sort());
    assert.equal(smsWrites.length, 2);
    await assert.rejects(approveCustomerFaceAccessRestoration(scope, newcomer.id, facility.id), /HIKCENTRAL_RESTORATION_NOT_READY/);
    const paid = await db.payment.create({ data: { accountId: secondTenancy.accountId, amount: 100, method: "EFT", status: "SUCCEEDED", idempotencyKey: randomUUID() } });
    await db.ledgerEntry.create({ data: { accountId: secondTenancy.accountId, type: "PAYMENT", amount: 100, description: "Synthetic verified receipt", effectiveAt: new Date(), externalRef: paid.idempotencyKey } });
    await db.auditEvent.create({ data: { organisationId: org.id, facilityId: facility.id, actorId: staff.id, action: "payment.posted", entityType: "Payment", entityId: paid.id } });
    await db.account.update({ where: { id: secondTenancy.accountId }, data: { balance: 0 } });
    assert.equal((await processHikCentralAccessLocks()).restored, 1);
    assert.deepEqual(writes.slice(-2), ["add:12", "add:7"]);
    assert.equal((await setCustomerFaceManualLock(scope, newcomer.id, facility.id, true, "Manager hold for review", day)).status, "DEFERRED");
    assert.equal((await processHikCentralAccessLocks(night)).locked, 1);
    assert.deepEqual(writes.slice(-2).sort(), ["delete:12", "delete:7"].sort());
    assert.equal((await processHikCentralAccessLocks()).restored, 0);
    assert.equal((await setCustomerFaceManualLock(scope, newcomer.id, facility.id, false, "Manager cleared review")).status, "GRANTED");
    assert.deepEqual(writes.slice(-2), ["add:12", "add:7"]);
    await db.tenancy.update({ where: { id: secondTenancy.id }, data: { status: "CLOSED" } });
    assert.equal((await reconcileCustomerFaceAccess(scope, newcomer.id, facility.id, night)).status, "REVOKED");
    assert.deepEqual(writes.slice(-2).sort(), ["delete:12", "delete:7"].sort());
    await disableHikCentralLockPolicy(scope, facility.id);
    assert.equal(await hikCentralLockPolicy(org.id, facility.id), null);

    let providerPersonDeleted = false;
    let providerLookupFailed = false;
    globalThis.fetch = (async (url) => {
      const path = String(url);
      if (path.endsWith("/person/personId/personInfo")) return providerLookupFailed ? Response.json({ code: "1001", msg: "Permission denied" }) : providerPersonDeleted ? Response.json({ code: "1001", msg: "Person not found" }) : Response.json({ code: "0", data: { personId: "2001", personCode, personGivenName: "Jane", personFamilyName: "Tester" } });
      if (path.endsWith("/person/personCode/personInfo")) return Response.json({ code: "1001", msg: "Person not found" });
      if (path.endsWith("/person/advance/personList")) return Response.json({ code: "0", data: { total: 0, list: [] } });
      throw Error(`Unexpected provider request: ${path}`);
    }) as typeof fetch;
    await assert.rejects(reconcileDeletedHikCentralPerson(scope, { facilityId: facility.id, customerId: newcomer.id, expectedPersonId: "2001" }), /HIKCENTRAL_PERSON_STILL_EXISTS/);
    providerLookupFailed = true;
    await assert.rejects(reconcileDeletedHikCentralPerson(scope, { facilityId: facility.id, customerId: newcomer.id, expectedPersonId: "2001" }), /HIKCENTRAL_PERSON_LOOKUP_FAILED/);
    assert.equal((await db.integrationIdentityLink.findUniqueOrThrow({ where: { customerId: newcomer.id } })).hikCentralPersonId, "2001");
    providerLookupFailed = false;
    providerPersonDeleted = true;
    assert.deepEqual(await reconcileDeletedHikCentralPerson(scope, { facilityId: facility.id, customerId: newcomer.id, expectedPersonId: "2001" }), { customerId: newcomer.id, previousPersonId: "2001", status: "PROVIDER_REMOVED" });
    assert.equal((await db.integrationIdentityLink.findUniqueOrThrow({ where: { customerId: newcomer.id } })).hikCentralPersonId, null);
    assert.equal((await db.hikCentralFaceCapture.findUniqueOrThrow({ where: { customerId: newcomer.id } })).status, "PROVIDER_REMOVED");
    assert.equal(await db.hikCentralAccessGrant.count({ where: { customerId: newcomer.id } }), 0);
    assert.ok((await issueHikCentralFaceHandoff(scope, { customerId: newcomer.id, facilityId: facility.id, version: stored.version })).token);

    const possibleDuplicate = await db.customer.create({ data: { organisationId: org.id, firstName: "Bob", lastName: "Tester" } });
    let duplicateWrites = 0;
    globalThis.fetch = (async (url) => {
      const path = String(url);
      if (path.endsWith("/person/personCode/personInfo")) return Response.json({ code: "1001", msg: "Person not found" });
      if (path.endsWith("/org/orgList")) return Response.json({ code: "0", data: { list: [{ orgIndexCode: "97", orgName: "STOR24" }] } });
      if (path.endsWith("/person/single/add")) { duplicateWrites++; return Response.json({ code: "1001", msg: "Person code already exists" }); }
      duplicateWrites++;
      throw Error("A duplicate rejection must never trigger another provider write");
    }) as typeof fetch;
    const duplicateHandoff = await issueHikCentralFaceHandoff(scope, { customerId: possibleDuplicate.id, facilityId: facility.id, version: 0 });
    const duplicateDetails = await hikCentralFaceHandoff(duplicateHandoff.token);
    await captureHikCentralFaceHandoff(duplicateHandoff.token, { policyHash: duplicateDetails.policyHash, consent: true, image });
    const duplicatePhoto = await db.hikCentralFaceCapture.findUniqueOrThrow({ where: { customerId: possibleDuplicate.id } });
    (await previewHikCentralFace(scope, duplicatePhoto.id, duplicatePhoto.version)).fill(0);
    assert.deepEqual(await decideHikCentralFace(scope, duplicatePhoto.id, duplicatePhoto.version, "SEND"), { status: "PROVIDER_UNCERTAIN" });
    assert.equal(duplicateWrites, 1);
    assert.equal((await db.hikCentralFaceCapture.findUniqueOrThrow({ where: { id: duplicatePhoto.id } })).status, "PROVIDER_UNCERTAIN");
    assert.equal(await db.integrationIdentityLink.findUnique({ where: { customerId: possibleDuplicate.id } }), null);

    const alreadyAtHikCentral = await db.customer.create({ data: { organisationId: org.id, firstName: "Brett Test", lastName: "Dovey" } });
    globalThis.fetch = (async (url) => {
      assert.match(String(url), /\/person\/personCode\/personInfo$/);
      return Response.json({ code: "0", data: { personId: "1150", personCode: hikCentralCustomerCode(org.id, alreadyAtHikCentral.id), orgIndexCode: "97", personGivenName: "Brett", personFamilyName: "Dovey" } });
    }) as typeof fetch;
    const existingCodeHandoff = await issueHikCentralFaceHandoff(scope, { customerId: alreadyAtHikCentral.id, facilityId: facility.id, version: 0 });
    const existingCodeDetails = await hikCentralFaceHandoff(existingCodeHandoff.token);
    await captureHikCentralFaceHandoff(existingCodeHandoff.token, { policyHash: existingCodeDetails.policyHash, consent: true, image });
    const existingCodePhoto = await db.hikCentralFaceCapture.findUniqueOrThrow({ where: { customerId: alreadyAtHikCentral.id } });
    (await previewHikCentralFace(scope, existingCodePhoto.id, existingCodePhoto.version)).fill(0);
    await assert.rejects(decideHikCentralFace(scope, existingCodePhoto.id, existingCodePhoto.version, "SEND"), /HIKCENTRAL_PERSON_REVIEW_REQUIRED/);
    assert.equal((await db.hikCentralFaceCapture.findUniqueOrThrow({ where: { id: existingCodePhoto.id } })).status, "WAITING_REVIEW");
    globalThis.fetch = (async () => Response.json({ code: "1028", msg: "Search temporarily unavailable" })) as typeof fetch;
    await assert.rejects(decideHikCentralFace(scope, existingCodePhoto.id, existingCodePhoto.version, "SEND"), /HIKCENTRAL_PERSON_LOOKUP_FAILED/);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [index, name] of ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_SMS_FROM", "AUTH_SECRET"].entries()) if (previousTwilio[index] === undefined) delete process.env[name]; else process.env[name] = previousTwilio[index];
    if (previousKey === undefined) delete process.env.INTEGRATION_CONFIG_ENCRYPTION_KEY; else process.env.INTEGRATION_CONFIG_ENCRYPTION_KEY = previousKey;
    await db.$disconnect();
  }
});

test("staff can email a photo-only request to a prospect or a recorded paper move-in", async t => {
  assert.equal(process.env.MERCHANDISE_DB_TEST, "isolated-ci");
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL!).hostname));
  const key = randomUUID();
  const org = await db.organisation.create({ data: { name: "Synthetic remote photo", slug: key } });
  const store = await db.facility.create({ data: { organisationId: org.id, name: "Synthetic store", code: key } });
  const other = await db.facility.create({ data: { organisationId: org.id, name: "Other synthetic store", code: randomUUID() } });
  const staff = await db.user.create({ data: { organisationId: org.id, email: key + "@example.invalid", name: "Synthetic manager" } });
  const role = await db.role.create({ data: { organisationId: org.id, name: "Photo manager", permissions: ["access.manage"] } });
  await db.roleAssignment.create({ data: { roleId: role.id, userId: staff.id, facilityId: store.id } });
  const prospect = await db.customer.create({ data: { organisationId: org.id, firstName: "Prospective", lastName: "Tenant", email: "prospect@example.invalid", leads: { create: { facilityId: store.id, source: "WALK_IN" } } } });
  const tenant = await db.customer.create({ data: { organisationId: org.id, firstName: "Paper", lastName: "Tenant", email: "paper@example.invalid" } });
  const account = await db.account.create({ data: { customerId: tenant.id, accountNumber: key } });
  const type = await db.unitType.create({ data: { facilityId: store.id, name: key, features: [] } });
  const unit = await db.unit.create({ data: { facilityId: store.id, unitTypeId: type.id, number: key, monthlyRate: 100, status: "OCCUPIED" } });
  await db.tenancy.create({ data: { facilityId: store.id, customerId: tenant.id, accountId: account.id, startDate: new Date(), status: "ACTIVE", occupancies: { create: { unitId: unit.id, startDate: new Date(), monthlyRate: 100, status: "ACTIVE" } } } });
  await db.facialPhotoControl.create({ data: { organisationId: org.id, controllerUserId: staff.id, enabled: true } });
  await db.facialPhotoMaintenance.upsert({ where: { id: "expiry" }, create: { id: "expiry", completedAt: new Date() }, update: { completedAt: new Date() } });
  const scope = { organisationId: org.id, userId: staff.id, facilityIds: [store.id], unrestrictedFacilities: false };
  const settings = { HIKCENTRAL_EMAIL_PHOTO_POLICIES_JSON: "", AUTH_SECRET: "synthetic-remote-photo-auth-key-for-tests", EMAIL_PROVIDER: "resend", INTEGRATION_CONFIG_ENCRYPTION_KEY: "synthetic-remote-photo-encryption-key", APP_URL: "https://portal.stor24.co.za" };
  const old = Object.fromEntries(Object.keys(settings).map(name => [name, process.env[name]]));
  Object.assign(process.env, settings);
  const emails: { to: string; token: string; text: string; html: string }[] = [];
  const provider = t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(url), "https://api.resend.com/emails", "only the simulated email provider may be called");
    const mail = JSON.parse(String(init?.body));
    emails.push({ to: mail.to, text: mail.text, html: mail.html, token: mail.text.match(/\/access\/capture\/email#([A-Za-z0-9_-]{43})/)?.[1] ?? "" });
    return /unconfirmed@example\.invalid/.test(mail.to) ? new Response(null, { status: 503 }) : Response.json({ id: "synthetic" });
  });
  const requestPhoto = (customerId: string, facilityId = store.id) => emailHikCentralFaceHandoff(scope, { customerId, facilityId, version: 0 });
  try {
    await assert.rejects(requestPhoto(prospect.id), /PHOTO_POLICY_PENDING/);
    const policy = { enabled: true, version: "synthetic-email-policy", notice: "Synthetic photo consent notice used only in an isolated database test.", consentLabel: "Synthetic remote photo consent", approvalReference: "CI-only", retentionHours: 72, alternativeContact: "Contact synthetic staff for an alternative." };
    process.env.HIKCENTRAL_EMAIL_PHOTO_POLICIES_JSON = JSON.stringify({ [org.id]: policy });
    await assert.rejects(requestPhoto(prospect.id), /PHOTO_POLICY_PENDING/, "an unscoped policy must not enable a store");
    process.env.HIKCENTRAL_EMAIL_PHOTO_POLICIES_JSON = JSON.stringify({ [org.id]: { [store.id]: policy } });
    await db.lead.create({ data: { customerId: prospect.id, facilityId: other.id, source: "WALK_IN" } });
    const bothStores = { ...scope, facilityIds: [store.id, other.id] };
    await assert.rejects(emailHikCentralFaceHandoff(bothStores, { customerId: prospect.id, facilityId: other.id, version: 0 }), /PHOTO_POLICY_PENDING/);
    await assert.rejects(requestPhoto(prospect.id, other.id), /FACILITY_FORBIDDEN/);
    assert.equal(await db.communicationLog.count({ where: { organisationId: org.id } }), 0);
    const firstLink = await requestPhoto(prospect.id);
    const first = emails.at(-1)!;
    assert.equal(first.to, "prospect@example.invalid");
    assert.match(first.token, /^[A-Za-z0-9_-]{43}$/);
    const access = { communications: scope, collections: null, write: null };
    const query = { kind: "COMMUNICATION" as const, search: "Access photo link" };
    const history = await customerHistory(scope, prospect.id, query, access);
    const [item] = history.entries;
    assert.equal(history.entries.length, 1);
    assert.equal(item.title, "EMAIL · Access photo link");
    assert.equal(item.status, "SUCCEEDED");
    assert.equal(item.author, staff.name);
    assert.equal(item.facility, store.name);
    assert.ok(item.sentAt);
    assert.equal(item.deliveredAt, null);
    const original = await db.communicationLog.findUniqueOrThrow({ where: { id: item.id } });
    assert.equal(original.nextRetryAt, null);
    const otherScope = { ...scope, facilityIds: [other.id] };
    assert.equal((await customerHistory(otherScope, prospect.id, query, { ...access, communications: otherScope })).entries.length, 0);
    const exported = await buildCustomerHistoryExport(scope, prospect.id, query, access, { id: item.id, kind: "COMMUNICATION" });
    await hydrateCustomerHistoryMessages({ scope, customerId: prospect.id, phone: null, rows: exported.rows, access });
    assert.equal(exported.rows.length, 1);
    for (const evidence of [original, item, exported.rows[0]]) {
      const serialized = JSON.stringify(evidence);
      assert.ok(!serialized.includes(first.token));
      assert.doesNotMatch(serialized, /access\/capture\/email|prospect@example\.invalid/);
    }
    assert.ok(Math.abs(Date.parse(firstLink.expiresAt) - Date.now() - 86400000) < 5000);
    const expectedUrl = `https://portal.stor24.co.za/access/capture/email#${first.token}`;
    assert.ok(first.text.includes(`Upload my access photo: ${expectedUrl}`));
    assert.ok(first.html.includes(`<a href="${expectedUrl}" style="display:inline-block;background:#ff6b22;`));
    for (const message of [first.text, first.html]) {
      assert.match(message, /uses facial recognition to identify you at the entrance/);
      assert.match(message, /allow camera access/);
      assert.match(message, /works for 24 hours or until you submit one photo/);
      assert.match(message, /another way to access your unit/);
    }
    await assert.rejects(hikCentralFaceHandoff(first.token), /PHOTO_CHANGED/);
    await db.customer.update({ where: { id: prospect.id }, data: { email: "corrected@example.invalid" } });
    await assert.rejects(hikCentralFaceHandoff(first.token, undefined, true), /PHOTO_CHANGED/);
    await requestPhoto(prospect.id);
    await assert.rejects(hikCentralFaceHandoff(first.token, undefined, true), /PHOTO_CHANGED/);
    await requestPhoto(tenant.id);
    const image = new File([new Uint8Array(await sharp({ create: { width: 200, height: 200, channels: 3, background: "#777777" } }).jpeg().toBuffer())], "synthetic.jpg", { type: "image/jpeg" });
    for (const [customerId, to] of [[prospect.id, "corrected@example.invalid"], [tenant.id, "paper@example.invalid"]]) {
      const token = emails.findLast(email => email.to === to)!.token;
      const view = await hikCentralFaceHandoff(token, undefined, true);
      const input = { image, policyHash: view.policyHash, consent: true };
      await assert.rejects(captureHikCentralFaceHandoff(token, { ...input, consent: false }, undefined, true), /PHOTO_CONSENT_REQUIRED/);
      const results = await Promise.allSettled([captureHikCentralFaceHandoff(token, input, undefined, true), captureHikCentralFaceHandoff(token, input, undefined, true)]);
      assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
      await assert.rejects(hikCentralFaceHandoff(token, undefined, true), /PHOTO_CHANGED/);
      const photo = await db.hikCentralFaceCapture.findUniqueOrThrow({ where: { customerId } });
      assert.equal(photo.status, "WAITING_REVIEW");
      assert.equal(photo.expiresAt.getTime() - photo.consentAt.getTime(), 72 * 60 * 60_000);
      assert.ok(photo.encryptedImage);
      await assert.rejects(decideHikCentralFace(scope, photo.id, photo.version, "SEND"), /REMOTE_PHOTO_IDENTITY_REQUIRED/);
      await assert.rejects(decideHikCentralFace(scope, photo.id, photo.version, "SEND", true), /REMOTE_PHOTO_ACCESS_NOT_READY/);
    }
    assert.equal(await db.hikCentralAccessGrant.count({ where: { organisationId: org.id } }), 0);
    assert.equal(provider.mock.callCount(), 3);
    const expiredProspect = await db.customer.create({ data: { organisationId: org.id, firstName: "Expired", lastName: "Prospect", email: "expired@example.invalid", leads: { create: { facilityId: store.id, source: "WALK_IN" } } } });
    await requestPhoto(expiredProspect.id);
    const expiredToken = emails.at(-1)!.token;
    await db.hikCentralFaceHandoff.updateMany({ where: { customerId: expiredProspect.id }, data: { expiresAt: new Date(0) } });
    await assert.rejects(hikCentralFaceHandoff(expiredToken, undefined, true), /PHOTO_CHANGED/);
    await db.lead.updateMany({ where: { customerId: expiredProspect.id }, data: { stage: "LOST" } });
    await assert.rejects(requestPhoto(expiredProspect.id), /REMOTE_PHOTO_CUSTOMER_UNAVAILABLE/);
    const company = await db.customer.create({ data: { organisationId: org.id, type: "BUSINESS", companyName: "Synthetic company" } });
    await db.tenancy.update({ where: { accountId: account.id }, data: { customerId: company.id } });
    await db.account.update({ where: { id: account.id }, data: { customerId: company.id } });
    const representative = await db.customer.create({ data: { organisationId: org.id, firstName: "Named", lastName: "Representative", email: "representative@example.invalid", accessCompanyId: company.id } });
    await requestPhoto(representative.id);
    assert.equal(emails.at(-1)?.to, "representative@example.invalid");
    await assert.rejects(requestPhoto(representative.id, other.id), /FACILITY_FORBIDDEN/);
    const unconfirmed = await db.customer.create({ data: { organisationId: org.id, firstName: "Unconfirmed", lastName: "Prospect", email: "unconfirmed@example.invalid", leads: { create: { facilityId: store.id, source: "WALK_IN" } } } });
    await assert.rejects(requestPhoto(unconfirmed.id), /REMOTE_PHOTO_DELIVERY_FAILED/);
    const [failed] = (await customerHistory(scope, unconfirmed.id, query, access)).entries;
    assert.equal(failed.status, "FAILED");
    assert.equal(failed.sentAt, null);
    assert.equal(await db.hikCentralFaceHandoff.count({ where: { customerId: unconfirmed.id } }), 0);
    await assert.rejects(hikCentralFaceHandoff(emails.at(-1)!.token, undefined, true), /PHOTO_CHANGED/);
  } finally {
    provider.mock.restore();
    for (const [name, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
