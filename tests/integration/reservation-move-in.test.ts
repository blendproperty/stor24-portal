import {newPublicInitialRent} from "../../src/lib/public-initial-rent";
import { deliverBookingConfirmation } from "../../src/lib/payments/booking-confirmation-email";
import { seedApprovedPhoto } from "./helpers/approved-photo";
import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { db } from "../../src/lib/db";
import { confirmReservationMoveIn, getReservationMoveInReadiness, getStaffReservationMoveIn, saveStaffUseException } from "../../src/lib/reservation-move-in";
import { getMoveInProgress } from "../../src/lib/move-in-progress";
import { legacyHandoverReadiness } from "../../src/lib/legacy-handover";
import { marketingWorkspace } from "../../src/lib/marketing-service";
import { marketingReport } from "../../src/lib/marketing-reporting";
import { moveIn } from "../../src/lib/leasing-service";
import { recordReservationReceipt } from "../../src/lib/reservation-payment";
import { settleVerifiedBookingPayment } from "../../src/lib/payments/booking-payment-settlement";
import { testPaymentReviewAccounts } from "../../src/lib/payments/test-payment-review";
import { encryptIntegrationSecret } from "../../src/lib/integrations/integration-secret-vault";
import { userRemovalDependencies } from "../../src/lib/staff-user-removal";
import { BLOCK24_FACE_DOORS, MIDPOINT_NON_TENANT_DOORS, STOR24_FACE_DOORS } from "../../src/lib/integrations/hikcentral-door-scope";

test("isolated PostgreSQL signed reservation handover", async t => {
  assert.equal(process.env.MERCHANDISE_DB_TEST, "isolated-ci");
  assert.equal(new URL(process.env.DATABASE_URL!).hostname, "localhost");
  async function fixture() {
    const key = randomUUID();
    const org = await db.organisation.create({ data: { name: "CI only", slug: key } });
    const facility = await db.facility.create({ data: { organisationId: org.id, name: "CI store", code: key } });
    const user = await db.user.create({ data: { organisationId: org.id, email: `${key}@example.invalid`, name: "CI staff" } });
    const customer = await db.customer.create({ data: { organisationId: org.id } });
    const type = await db.unitType.create({ data: { facilityId: facility.id, name: key, features: [] } });
    const unit = await db.unit.create({ data: { facilityId: facility.id, unitTypeId: type.id, number: key, monthlyRate: 100, status: "RESERVED" } });
    const content = "Immutable CI signed agreement";
    const pdf = Buffer.from("CI signed PDF bytes");
    const startDate = new Date(Date.now() - 86400000);
    const reservation = await db.reservation.create({ data: { facilityId: facility.id, customerId: customer.id, unitId: unit.id, quotedRate: 100, intendedMoveIn: startDate, publicLease: { create: {
      status: "SIGNED", version: "ci", paymentMethod: "EFT", content, clauses: [], sha256: createHash("sha256").update(content).digest("hex"), signingToken: randomUUID(), expiresAt: new Date(), signedAt: new Date(), signedPdf: pdf, signedPdfSha256: createHash("sha256").update(pdf).digest("hex"),
    } } } });
    const account = await db.account.create({ data: { customerId: customer.id, accountNumber: `ST24-T-${reservation.id}`, balance: -100 } });
    const payment = await db.payment.create({ data: { accountId: account.id, amount: 100, method: "EFT", status: "SUCCEEDED", processedAt: new Date(), idempotencyKey: key } });
    const receipt = await db.ledgerEntry.create({ data: { accountId: account.id, type: "PAYMENT", amount: 100, description: "CI receipt", effectiveAt: new Date(), externalRef: key, createdById: user.id } });
    const scope = { userId: user.id, organisationId: org.id, facilityIds: [facility.id], unrestrictedFacilities: false };
    await seedApprovedPhoto(org.id, reservation.id, user.id);
    return { org, facility, customer, unit, reservation, account, payment, receipt, scope, pdf, startDate };
  }
  async function unchanged(f: Awaited<ReturnType<typeof fixture>>) {
    assert.equal(await db.tenancy.count({ where: { accountId: f.account.id } }), 0);
    assert.equal((await db.reservation.findUniqueOrThrow({ where: { id: f.reservation.id } })).status, "ACTIVE");
    assert.equal((await db.unit.findUniqueOrThrow({ where: { id: f.unit.id } })).status, "RESERVED");
  }
  try {
    await t.test("approved staff-use move-in records the earlier date at R0 without a photo or financial changes", async () => {
      const f = await fixture();
      const reviewer = await db.user.create({ data: {
        organisationId: f.org.id, email: `${randomUUID()}@example.invalid`, name: "CI reviewer",
      } });
      const reviewerScope = { ...f.scope, userId: reviewer.id };
      const where = { id: f.reservation.id };
      const date = new Date("2026-01-09T00:00:00+02:00");
      await db.reservation.update({ where, data: { intendedMoveIn: date, initialRentSnapshot: newPublicInitialRent(100, date) } });
      const originalLease = await db.publicReservationLease.findUniqueOrThrow({ where: { reservationId: f.reservation.id } });
      const request = { action: "request" as const, reason: "Approved employee storage at this unit" };
      await assert.rejects(saveStaffUseException({ ...f.scope, facilityIds: [] }, f.reservation.id, request), /STAFF_USE_UNAVAILABLE/);
      const deletedUserId = randomUUID();
      await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(143, 2441)::text`;
        await tx.deletedStaffIdentity.create({ data: { id: deletedUserId } });
      });
      await assert.rejects(saveStaffUseException({ ...f.scope, userId: deletedUserId }, f.reservation.id, request), /A deleted staff identity/);
      const results = await Promise.allSettled([
        saveStaffUseException(f.scope, f.reservation.id, request),
        saveStaffUseException(f.scope, f.reservation.id, request),
      ]);
      assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
      const pending = (await db.reservation.findUniqueOrThrow({ where })).staffUseException as { id: string };
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id, "2026-01-08"), /MOVE_IN_NOT_READY/);
      await unchanged(f);
      const approve = { action: "approve" as const, requestId: pending.id };
      await assert.rejects(saveStaffUseException(f.scope, f.reservation.id, approve), /STAFF_USE_SELF_APPROVAL/);
      await assert.rejects(saveStaffUseException(reviewerScope, f.reservation.id, { ...approve, requestId: randomUUID() }), /STAFF_USE_CHANGED/);
      await db.reservation.update({ where, data: { quotedRate: 101, initialRentSnapshot: newPublicInitialRent(101, date) } });
      await assert.rejects(saveStaffUseException(reviewerScope, f.reservation.id, approve), /STAFF_USE_CHANGED/);
      await db.reservation.update({ where, data: { quotedRate: 100, initialRentSnapshot: newPublicInitialRent(100, date) } });
      await saveStaffUseException(reviewerScope, f.reservation.id, approve);
      assert.ok((await userRemovalDependencies(db, reviewer.id)).includes("Reservation data"));
      await assert.rejects(saveStaffUseException(reviewerScope, f.reservation.id, approve), /STAFF_USE_CHANGED/);
      await db.facialPhotoSubmission.deleteMany({ where: { reservationId: f.reservation.id } });
      const { readiness } = await getStaffReservationMoveIn(f.scope, f.reservation.id);
      assert.equal(readiness.ready, false);
      assert.equal(readiness.pastHandoverReady, true);
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id, "9999-01-01"), /MOVE_IN_HANDOVER_DATE/);
      await assert.rejects(confirmReservationMoveIn({ ...f.scope, facilityIds: [] }, f.reservation.id, "2026-01-08"), /NOT_FOUND/);
      await unchanged(f);
      const { tenancyId } = await confirmReservationMoveIn(f.scope, f.reservation.id, "2026-01-08");
      const occupancy = await db.occupancy.findFirstOrThrow({ where: { tenancyId } });
      assert.equal(Number(occupancy.monthlyRate), 0);
      assert.equal(occupancy.status, "ACTIVE");
      assert.equal(occupancy.accessState, "PENDING");
      assert.deepEqual(occupancy.startDate, date);
      assert.equal((await db.unit.findUniqueOrThrow({ where: { id: f.unit.id } })).status, "OCCUPIED");
      const handover = await db.auditEvent.findFirstOrThrow({ where: { entityId: tenancyId, action: "tenancy.key_handover_confirmed" } });
      assert.equal((handover.after as { handedOverOn: string }).handedOverOn, "2026-01-08");
      assert.equal((handover.after as { existingAccessConfirmed: boolean }).existingAccessConfirmed, true);
      assert.equal((await getMoveInProgress(f.scope, f.reservation.id)).handedOverOn, "2026-01-08");
      assert.equal((await legacyHandoverReadiness(f.scope, tenancyId)).pastHandover, null);
      assert.equal(await db.facialPhotoSubmission.count({ where: { reservationId: f.reservation.id } }), 0);
      assert.equal(await db.hikCentralAccessGrant.count({ where: { customerId: f.customer.id } }), 0);
      assert.equal(Number((await db.reservation.findUniqueOrThrow({ where })).quotedRate), 100);
      assert.equal(Number((await db.account.findUniqueOrThrow({ where: { id: f.account.id } })).balance), -100);
      assert.deepEqual(await db.ledgerEntry.findMany({ where: { accountId: f.account.id } }), [f.receipt]);
      assert.deepEqual(await db.payment.findUniqueOrThrow({ where: { id: f.payment.id } }), f.payment);
      assert.deepEqual(await db.publicReservationLease.findUniqueOrThrow({ where: { reservationId: f.reservation.id } }), originalLease);
      assert.equal(await db.auditEvent.count({ where: { entityId: f.reservation.id, action: "reservation.staff_use_approved", actorId: reviewer.id } }), 1);
      assert.equal((await confirmReservationMoveIn(f.scope, f.reservation.id)).idempotent, true);
      assert.equal((await confirmReservationMoveIn(f.scope, f.reservation.id, "2026-01-08")).idempotent, true);
    });

    await t.test("an accepted customer face receives both narrow levels when keys are handed over", async () => {
      const f = await fixture();
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id, "2026-01-08"), /MOVE_IN_NOT_READY/);
      const previousFetch = globalThis.fetch, previousKey = process.env.INTEGRATION_CONFIG_ENCRYPTION_KEY;
      process.env.INTEGRATION_CONFIG_ENCRYPTION_KEY = "isolated-hikcentral-handover-test-key";
      const members = new Set<string>(), writes: string[] = [];
      try {
        await db.integrationConnection.create({ data: { organisationId: f.org.id, category: "ACCESS_CONTROL", provider: "HIKCENTRAL", status: "CONFIGURED", config: { endpoint: "https://hikcentral.example.invalid", userId: "admin", appKeyEncrypted: encryptIntegrationSecret("synthetic-key"), appSecretEncrypted: encryptIntegrationSecret("synthetic-secret") } } });
        await db.integrationConnection.create({ data: { organisationId: f.org.id, facilityId: f.facility.id, category: "ACCESS_CONTROL", provider: "HIKCENTRAL", status: "CONFIGURED", config: { organisationIndexCode: "97", doorIndexCodes: STOR24_FACE_DOORS, accessLevelIds: ["12", "7"], nightlyClearanceRequired: true } } });
        await db.integrationIdentityLink.create({ data: { organisationId: f.org.id, customerId: f.customer.id, hikCentralPersonId: "2001", status: "ACTIVE", linkedAt: new Date() } });
        await db.hikCentralFaceCapture.create({ data: { organisationId: f.org.id, facilityId: f.facility.id, customerId: f.customer.id, personId: "2001", status: "PROVIDER_ACCEPTED", imageSha256: "a".repeat(64), policyVersion: "test", policyHash: "b".repeat(64), consentNotice: "Synthetic consent", consentAt: new Date(), expiresAt: new Date(Date.now() + 3600_000), providerAcceptedAt: new Date() } });
        globalThis.fetch = (async (url, init) => {
          const path = String(url), body = JSON.parse(String(init?.body));
          if (path.endsWith("/privilege/group")) return Response.json({ code: "0", data: { list: [{ privilegeGroupId: "12", privilegeGroupName: "Block24", ElementList: BLOCK24_FACE_DOORS.map(ID => ({ Element: { ID } })) }, { privilegeGroupId: "7", privilegeGroupName: "DRIVERS", ElementList: MIDPOINT_NON_TENANT_DOORS.map(ID => ({ Element: { ID } })) }] } });
          if (path.endsWith("/person/personId/personInfo")) return Response.json({ code: "0", data: { personId: "2001", personCode: "S24TEST", personGivenName: "Synthetic", personFamilyName: "Customer" } });
          if (path.endsWith("/privilege/group/single/personList")) return Response.json({ code: "0", data: { list: members.has(body.privilegeGroupId) ? [{ id: "2001" }] : [] } });
          if (path.endsWith("/privilege/group/single/addPersons")) { members.add(body.privilegeGroupId); writes.push(body.privilegeGroupId); return Response.json({ code: "0", data: "" }); }
          throw Error(`Unexpected HikCentral call ${path}`);
        }) as typeof fetch;
        const first = await confirmReservationMoveIn(f.scope, f.reservation.id);
        assert.equal(first.idempotent, false);
        assert.deepEqual(writes, ["12", "7"]);
        assert.equal(await db.hikCentralAccessGrant.count({ where: { customerId: f.customer.id, status: "GRANTED" } }), 2);
        assert.equal((await confirmReservationMoveIn(f.scope, f.reservation.id)).idempotent, true);
        assert.deepEqual(writes, ["12", "7"]);
      } finally {
        globalThis.fetch = previousFetch;
        if (previousKey === undefined) delete process.env.INTEGRATION_CONFIG_ENCRYPTION_KEY; else process.env.INTEGRATION_CONFIG_ENCRYPTION_KEY = previousKey;
      }
    });
    await t.test("invalid saved pricing returns a blocker and cannot hand over a paid signed booking", async () => {
      const f = await fixture();
      for (const quotedRate of [0, -100, 20000001]) {
        await db.reservation.update({where:{id:f.reservation.id},data:{quotedRate}});
        const readiness = await getReservationMoveInReadiness(f.scope, f.reservation.id);
        assert.equal(readiness.amountReviewRequired, true);
        assert.equal(readiness.paymentVerified, false);
        assert.equal(readiness.ready, false);
        assert.match(readiness.blockers.join(" "), /saved booking amount needs review/);
        await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
        await unchanged(f);
      }
    });
    await t.test("public prepaid schedule requires full payment and records both periods exactly once",async()=>{
      const f=await fixture(),date=new Date('2026-02-16T00:00:00+02:00');
      const businessDetails={companyName:"Synthetic company only",businessUse:"Synthetic business snapshot"};
      await db.unitType.update({where:{id:f.unit.unitTypeId},data:{useTypes:["MICRO_WAREHOUSE"]}});
      await db.unit.update({where:{id:f.unit.id},data:{floor:"Ground Floor"}});
      await db.reservation.update({where:{id:f.reservation.id},data:{productLine:"MICRO_WAREHOUSE",businessDetails,quotedRate:2800,intendedMoveIn:date,initialRentSnapshot:newPublicInitialRent(2800,date)}});
      assert.equal((await getReservationMoveInReadiness(f.scope,f.reservation.id)).paymentVerified,false);
      await db.payment.update({where:{id:f.payment.id},data:{amount:4100}});
      await db.ledgerEntry.update({where:{id:f.receipt.id},data:{amount:4100}});
      await db.account.update({where:{id:f.account.id},data:{balance:-4100}});
      assert.equal((await getReservationMoveInReadiness(f.scope,f.reservation.id)).requiredAmount,4100);
      const result=await confirmReservationMoveIn(f.scope,f.reservation.id);
      const tenancy=await db.tenancy.findUniqueOrThrow({where:{id:result.tenancyId}});
      assert.equal(tenancy.productLine,"MICRO_WAREHOUSE");assert.deepEqual(tenancy.businessDetails,businessDetails);
      assert.equal((await confirmReservationMoveIn(f.scope,f.reservation.id)).idempotent,true);
      const lines=await db.ledgerEntry.findMany({where:{accountId:f.account.id,type:'CHARGE'},orderBy:{externalRef:'asc'}});
      assert.deepEqual(lines.map(l=>[l.externalRef,Number(l.amount)]),[['RENT-2026-02',1300],['RENT-2026-03',2800]]);
      assert.equal(Number((await db.account.findUniqueOrThrow({where:{id:f.account.id}})).balance),0);
      assert.equal(Number((await db.occupancy.findFirstOrThrow({where:{tenancyId:result.tenancyId}})).monthlyRate),2800);
    });
    await t.test("verified sandbox confirmation is queued once and sends once without financial changes", async () => {
      const f = await fixture();
      await db.customer.update({where:{id:f.customer.id},data:{email:"confirmation@example.invalid",emailVerifiedAt:new Date()}});
      await db.reservation.update({where:{id:f.reservation.id},data:{publicReference:`CI-${randomUUID()}`}});
      await db.payment.update({where:{id:f.payment.id},data:{provider:"NETCASH",providerRef:f.payment.id,status:"TEST_PENDING",environment:"sandbox"}});
      const evidence={reference:f.payment.id,amount:100,accepted:true,requestTrace:"CI-confirmation"};
      await Promise.all(Array.from({length:4},()=>settleVerifiedBookingPayment(f.payment.id,evidence)));
      assert.equal(await db.webhookOutbox.count({where:{aggregateId:f.payment.id}}),1);
      assert.equal((await db.account.findUniqueOrThrow({where:{id:f.account.id}})).balance.toString(),"-100");
      assert.equal(await db.ledgerEntry.count({where:{accountId:f.account.id}}),1);
      let sends=0;
      const send=async(message: {subject:string;text:string;to:string})=>{sends++;assert.match(message.subject,/\[TEST\]/);assert.match(message.text,/no money received/);assert.match(message.text,new RegExp(f.unit.number));assert.equal(message.to,"confirmation@example.invalid");};
      await Promise.all(Array.from({length:4},()=>deliverBookingConfirmation(f.payment.id,send)));
      assert.equal(sends,1);
      assert.equal((await db.webhookOutbox.findUniqueOrThrow({where:{idempotencyKey:`booking-confirmation:${f.payment.id}`}})).status,"SUCCEEDED");
      await unchanged(f);
    });
    await t.test("failed confirmation is retained for review and never automatically duplicated", async () => {
      const f=await fixture();
      await db.customer.update({where:{id:f.customer.id},data:{email:"confirmation@example.invalid",emailVerifiedAt:new Date()}});
      await db.reservation.update({where:{id:f.reservation.id},data:{publicReference:`CI-${randomUUID()}`}});
      await db.payment.update({where:{id:f.payment.id},data:{provider:"NETCASH",providerRef:f.payment.id,status:"TEST_PENDING",environment:"sandbox"}});
      await settleVerifiedBookingPayment(f.payment.id,{reference:f.payment.id,amount:100,accepted:true,requestTrace:"CI-failed-email"});
      let sends=0;const send=async()=>{sends++;throw new Error("ambiguous provider response");};
      await deliverBookingConfirmation(f.payment.id,send);await deliverBookingConfirmation(f.payment.id,send);
      assert.equal(sends,1);
      assert.equal((await db.payment.findUniqueOrThrow({where:{id:f.payment.id}})).status,"TEST_SUCCEEDED");
      assert.equal((await db.webhookOutbox.findUniqueOrThrow({where:{idempotencyKey:`booking-confirmation:${f.payment.id}`}})).failureCode,"EMAIL_DELIVERY_REVIEW");
    });
    await t.test("live confirmation follows verified settlement; rejected evidence cannot queue mail", async () => {
      const f=await fixture();
      await db.customer.update({where:{id:f.customer.id},data:{email:"live@example.invalid",emailVerifiedAt:new Date()}});
      await db.reservation.update({where:{id:f.reservation.id},data:{publicReference:`CI-${randomUUID()}`}});
      await db.payment.update({where:{id:f.payment.id},data:{provider:"NETCASH",providerRef:f.payment.id,status:"PENDING",environment:"live"}});
      const evidence={reference:f.payment.id,amount:100,accepted:true,requestTrace:"CI-live-email"};
      await assert.rejects(settleVerifiedBookingPayment(f.payment.id,{...evidence,amount:99}),/MISMATCH/);
      await settleVerifiedBookingPayment(f.payment.id,{...evidence,accepted:false});
      assert.equal(await db.webhookOutbox.count({where:{aggregateId:f.payment.id}}),0);
      await settleVerifiedBookingPayment(f.payment.id,evidence);
      assert.equal((await db.account.findUniqueOrThrow({where:{id:f.account.id}})).balance.toString(),"-200");
      await deliverBookingConfirmation(f.payment.id,async message=>{assert.doesNotMatch(message.subject,/\[TEST\]/);assert.match(message.text,/not a tax invoice/);});
      assert.equal((await db.webhookOutbox.findUniqueOrThrow({where:{idempotencyKey:`booking-confirmation:${f.payment.id}`}})).status,"SUCCEEDED");
    });
    await t.test("concurrent confirmation preserves the signed PDF, exact account, balance and payments", async () => {
      const f = await fixture();
      const lead = await db.lead.create({ data: { facilityId: f.facility.id, customerId: f.customer.id, source: "WhatsApp", stage: "RESERVED" } });
      await db.reservation.update({ where: { id: f.reservation.id }, data: { leadId: lead.id } });
      await db.auditEvent.create({ data: { organisationId: f.org.id, facilityId: f.facility.id,
        entityType: "Lead", entityId: lead.id, action: "lead.attribution.captured", after: {
          source: "WHATSAPP_AD_REFERRAL", attribution: { source: "meta", medium: "paid_social", method: "whatsapp_ad", adId: "6054718821" },
        },
      } });
      assert.equal((await marketingWorkspace(f.scope)).leads.find(row => row.id === lead.id)?.won, false);
      assert.equal((await getReservationMoveInReadiness(f.scope, f.reservation.id)).ready, true);
      const [a, b] = await Promise.all([confirmReservationMoveIn(f.scope, f.reservation.id), confirmReservationMoveIn(f.scope, f.reservation.id)]);
      assert.equal(a.tenancyId, b.tenancyId);
      assert.equal((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).stage, "WON");
      assert.equal(await db.auditEvent.count({ where: { entityId: lead.id, action: "lead.stage_changed" } }), 1);
      const marketing = await marketingWorkspace(f.scope);
      const attributed = marketing.leads.find(row => row.id === lead.id);
      assert.equal(attributed?.attribution?.whatsAppAdId, "6054718821");
      assert.equal(attributed?.source, "WhatsApp");
      assert.equal(attributed?.won, true);
      const report = marketingReport(marketing.leads, marketing.campaigns, "2000-01-01", "2099-12-31", f.facility.id);
      assert.deepEqual(report.advertising.map(({ adId, leads, won }) => ({ adId, leads, won })), [{ adId: "6054718821", leads: 1, won: 1 }]);
      const tenancy = await db.tenancy.findUniqueOrThrow({ where: { id: a.tenancyId }, include: { occupancies: true, documents: true } });
      assert.equal(tenancy.accountId, f.account.id);
      assert.equal(tenancy.status, "ACTIVE");
      assert.equal(tenancy.startDate.toISOString(), f.startDate.toISOString());
      assert.equal(tenancy.occupancies.length, 1);
      assert.equal(tenancy.occupancies[0].accessState, "PENDING");
      assert.equal(tenancy.documents.length, 1);
      assert.equal(tenancy.documents[0].provider, "PUBLIC_RESERVATION");
      assert.equal(tenancy.documents[0].status, "SIGNED");
      const storedPdf = (await db.publicReservationLease.findUniqueOrThrow({ where: { reservationId: f.reservation.id } })).signedPdf;
      assert.ok(storedPdf);
      assert.deepEqual(Buffer.from(storedPdf), f.pdf);
      assert.equal(await db.account.count({ where: { customerId: f.customer.id } }), 1);
      assert.equal(await db.payment.count({ where: { accountId: f.account.id } }), 1);
      assert.equal(await db.ledgerEntry.count({ where: { accountId: f.account.id } }), 1);
      assert.equal((await db.account.findUniqueOrThrow({ where: { id: f.account.id } })).balance.toString(), "-100");
      assert.equal(await db.auditEvent.count({ where: { entityId: a.tenancyId, action: "tenancy.key_handover_confirmed" } }), 1);
      assert.equal(await db.biometricEnrollment.count({ where: { customerId: f.customer.id } }), 0);
    });
    for (const status of ["PENDING", "FAILED", "TEST_SUCCEEDED"] as const) await t.test(`${status} payment cannot clear handover`, async () => {
      const f = await fixture();
      await db.payment.update({ where: { id: f.payment.id }, data: { status } });
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      await unchanged(f);
    });
    await t.test("sandbox success and short payment are not cleared money", async () => {
      const f = await fixture();
      await db.payment.update({ where: { id: f.payment.id }, data: { idempotencyKey: `netcash-public-test-${randomUUID()}` } });
      assert.equal((await getReservationMoveInReadiness(f.scope, f.reservation.id)).testPayment, true);
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      await db.payment.update({ where: { id: f.payment.id }, data: { idempotencyKey: f.payment.idempotencyKey, amount: 10 } });
      await db.ledgerEntry.update({ where: { id: f.receipt.id }, data: { amount: 10 } });
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      await unchanged(f);
    });
    await t.test("signature, PDF integrity and future dates fail closed", async () => {
      const f = await fixture();
      await db.publicReservationLease.update({ where: { reservationId: f.reservation.id }, data: { status: "READY" } });
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      await db.publicReservationLease.update({ where: { reservationId: f.reservation.id }, data: { status: "SIGNED", signedPdf: Buffer.from("changed") } });
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_DOCUMENT_REVIEW/);
      await db.publicReservationLease.update({ where: { reservationId: f.reservation.id }, data: { signedPdf: f.pdf } });
      await db.reservation.update({ where: { id: f.reservation.id }, data: { intendedMoveIn: new Date(Date.now() + 86400000) } });
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      await unchanged(f);
    });
    await t.test("wrong organisation, facility and account owner cannot hand over", async () => {
      const f = await fixture();
      await assert.rejects(confirmReservationMoveIn({ ...f.scope, organisationId: "wrong" }, f.reservation.id), /NOT_FOUND/);
      await assert.rejects(confirmReservationMoveIn({ ...f.scope, facilityIds: [] }, f.reservation.id), /NOT_FOUND/);
      const other = await db.customer.create({ data: { organisationId: f.org.id } });
      await db.account.update({ where: { id: f.account.id }, data: { customerId: other.id } });
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      await unchanged(f);
    });
    await t.test("reversed receipt and unavailable unit cannot hand over", async () => {
      const f = await fixture();
      await db.ledgerEntry.create({ data: { accountId: f.account.id, type: "REVERSAL", amount: 100, reversalOfId: f.receipt.id, description: "CI reversal", effectiveAt: new Date() } });
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      const other = await fixture();
      await db.unit.update({ where: { id: other.unit.id }, data: { status: "SERVICE" } });
      await assert.rejects(confirmReservationMoveIn(other.scope, other.reservation.id), /MOVE_IN_NOT_READY/);
      await unchanged(f);
    });
    await t.test("legacy direct move-in cannot send another lease for a reserved signed unit", async () => {
      const f = await fixture();
      const input = { facilityId: f.facility.id, customerId: f.customer.id, unitId: f.unit.id, startDate: f.startDate, initialCharge: 0, accessState: "PENDING", paymentMethod: "EFT" as const };
      await assert.rejects(moveIn(f.scope, input), /CONFLICT/);
      await assert.rejects(moveIn(f.scope, { ...input, reservationId: f.reservation.id }), /SIGNED_RESERVATION_REQUIRES_HANDOVER/);
      await unchanged(f);
    });
    await t.test("a cancelled booking, missing receipt or payment for supplies cannot clear handover", async () => {
      const f = await fixture();
      await db.reservation.update({ where: { id: f.reservation.id }, data: { status: "CANCELLED" } });
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      await db.reservation.update({ where: { id: f.reservation.id }, data: { status: "ACTIVE" } });
      await db.ledgerEntry.update({ where: { id: f.receipt.id }, data: { externalRef: "not-this-payment" } });
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      await db.ledgerEntry.update({ where: { id: f.receipt.id }, data: { externalRef: f.payment.idempotencyKey } });
      await db.merchandiseOrder.create({ data: { accountId: f.account.id, organisationId: f.org.id, facilityId: f.facility.id, unitId: f.unit.id, total: 100, paymentId: f.payment.id, idempotencyKey: randomUUID(), expiresAt: new Date() } });
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      await unchanged(f);
    });
    await t.test("booking packages count towards the required payment", async () => {
      const f = await fixture();
      await db.reservationPackage.create({ data: { reservationId: f.reservation.id, packageCode: "CI", packageName: "CI package", priceSnapshot: 50, itemsSnapshot: [] } });
      const view = await getReservationMoveInReadiness(f.scope, f.reservation.id);
      assert.equal(view.requiredAmount, 150);
      assert.equal(view.paidAmount, 100);
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      await unchanged(f);
    });
    await t.test("provider success needs live provenance as well as its verified ledger receipt", async () => {
      const f = await fixture();
      await db.payment.update({ where: { id: f.payment.id }, data: { provider: "NETCASH", method: "PAY_NOW" } });
      await db.ledgerEntry.update({ where: { id: f.receipt.id }, data: { metadata: { paymentId: f.payment.id, verifiedStatus: { accepted: true } } } });
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      await db.ledgerEntry.update({ where: { id: f.receipt.id }, data: { metadata: { paymentId: f.payment.id, verifiedStatus: { accepted: true }, environment: "live" } } });
      assert.equal((await getReservationMoveInReadiness(f.scope, f.reservation.id)).ready, true);
      await confirmReservationMoveIn(f.scope, f.reservation.id);
    });
    await t.test("pre-tenancy receipt posts once under concurrency and clears only its own booking", async () => {
      const f = await fixture();
      await db.ledgerEntry.delete({ where: { id: f.receipt.id } });
      await db.payment.delete({ where: { id: f.payment.id } });
      await db.account.update({ where: { id: f.account.id }, data: { balance: 0 } });
      const input = { reservationId: f.reservation.id, requestId: randomUUID(), amount: 100, method: "EFT" as const, reference: "CI bank receipt", receivedAt: new Date(Date.now() - 10000), realPaymentConfirmed: true as const };
      const [a, b] = await Promise.all([recordReservationReceipt(f.scope, input), recordReservationReceipt(f.scope, input)]);
      assert.equal(a.paymentId, b.paymentId);
      assert.equal(await db.payment.count({ where: { accountId: f.account.id } }), 1);
      assert.equal(await db.ledgerEntry.count({ where: { accountId: f.account.id } }), 1);
      assert.equal((await db.account.findUniqueOrThrow({ where: { id: f.account.id } })).balance.toString(), "-100");
      await assert.rejects(recordReservationReceipt(f.scope, { ...input, requestId: randomUUID() }), /REFERENCE_EXISTS/);
      await assert.rejects(recordReservationReceipt(f.scope, { ...input, amount: 101 }), /CONFLICT/);
      await assert.rejects(recordReservationReceipt({ ...f.scope, facilityIds: [] }, input), /UNAVAILABLE/);
      assert.equal((await getReservationMoveInReadiness(f.scope, f.reservation.id)).ready, true);
      await confirmReservationMoveIn(f.scope, f.reservation.id);
      assert.equal((await recordReservationReceipt(f.scope, input)).idempotent, true);
    });
    await t.test("sandbox callbacks never post financial records, even with repeated success and decline", async () => {
      const f = await fixture();
      await db.ledgerEntry.delete({ where: { id: f.receipt.id } });
      await db.account.update({ where: { id: f.account.id }, data: { balance: 0 } });
      await db.payment.update({ where: { id: f.payment.id }, data: { provider: "NETCASH", providerRef: f.payment.id, status: "TEST_PENDING", environment: "sandbox" } });
      const evidence = { reference: f.payment.id, amount: 100, accepted: true, requestTrace: randomUUID() };
      await Promise.all([settleVerifiedBookingPayment(f.payment.id, evidence), settleVerifiedBookingPayment(f.payment.id, evidence)]);
      await settleVerifiedBookingPayment(f.payment.id, { ...evidence, accepted: false });
      assert.equal((await db.payment.findUniqueOrThrow({ where: { id: f.payment.id } })).status, "TEST_SUCCEEDED");
      assert.equal(await db.ledgerEntry.count({ where: { accountId: f.account.id } }), 0);
      assert.equal((await db.account.findUniqueOrThrow({ where: { id: f.account.id } })).balance.toString(), "0");
      assert.equal((await getReservationMoveInReadiness(f.scope, f.reservation.id)).ready, false);
      assert.equal((await testPaymentReviewAccounts([f.account.id])).size, 0);
    });
    await t.test("verified live callbacks post once, tolerate pending EFT and retain success", async () => {
      const f = await fixture();
      await db.ledgerEntry.delete({ where: { id: f.receipt.id } });
      await db.account.update({ where: { id: f.account.id }, data: { balance: 0 } });
      await db.payment.update({ where: { id: f.payment.id }, data: { provider: "NETCASH", providerRef: f.payment.id, status: "PENDING", environment: "live" } });
      const evidence = { reference: f.payment.id, amount: 100, accepted: false, requestTrace: randomUUID() };
      assert.equal((await settleVerifiedBookingPayment(f.payment.id, evidence)).terminal, false);
      await assert.rejects(settleVerifiedBookingPayment(f.payment.id, { ...evidence, amount: 99, accepted: true }), /MISMATCH/);
      await Promise.all([settleVerifiedBookingPayment(f.payment.id, { ...evidence, accepted: true }), settleVerifiedBookingPayment(f.payment.id, { ...evidence, accepted: true })]);
      await settleVerifiedBookingPayment(f.payment.id, evidence);
      assert.equal(await db.ledgerEntry.count({ where: { accountId: f.account.id } }), 1);
      assert.equal((await db.account.findUniqueOrThrow({ where: { id: f.account.id } })).balance.toString(), "-100");
      assert.equal((await getReservationMoveInReadiness(f.scope, f.reservation.id)).ready, true);
    });
    await t.test("legacy test balances are flagged without editing history; unknown provenance is held", async () => {
      const f = await fixture();
      await db.payment.update({ where: { id: f.payment.id }, data: { provider: "NETCASH", providerRef: f.payment.id, idempotencyKey: `netcash-public-test-${randomUUID()}` } });
      await db.ledgerEntry.update({ where: { id: f.receipt.id }, data: { metadata: { paymentId: f.payment.id } } });
      assert.equal((await testPaymentReviewAccounts([f.account.id])).has(f.account.id), true);
      const evidence = { reference: f.payment.id, amount: 100, accepted: true, requestTrace: randomUUID() };
      assert.equal((await settleVerifiedBookingPayment(f.payment.id, evidence)).financial, false);
      assert.equal(await db.ledgerEntry.count({ where: { accountId: f.account.id } }), 1);
      const other = await fixture();
      await db.payment.update({ where: { id: other.payment.id }, data: { provider: "NETCASH", providerRef: other.payment.id, status: "PENDING" } });
      await assert.rejects(settleVerifiedBookingPayment(other.payment.id, { ...evidence, reference: other.payment.id }), /ENVIRONMENT_REVIEW/);
      await db.payment.update({ where: { id: other.payment.id }, data: { status: "SUCCEEDED" } });
      await assert.rejects(settleVerifiedBookingPayment(other.payment.id, { ...evidence, reference: other.payment.id }), /ENVIRONMENT_REVIEW/);
    });
  } finally { await db.$disconnect(); }
});
