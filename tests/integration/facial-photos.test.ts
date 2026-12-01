import { photoControlSnapshot, setPhotoCollection, resolvedPhotoPolicy } from "../../src/lib/facial-photo-control";
import { getMoveInProgress } from "../../src/lib/move-in-progress";
import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { db } from "../../src/lib/db";
import { confirmReservationMoveIn, getReservationMoveInReadiness } from "../../src/lib/reservation-move-in";
import { facialPhotoPolicy } from "../../src/lib/facial-photo-security";
import { submitTenantPhoto, tenantPhotoStatus, withdrawTenantPhoto, listFacialPhotos, previewFacialPhoto, reviewFacialPhoto, expireFacialPhotos } from "../../src/lib/facial-photo-service";
import { additionalPersonPolicy, additionalPhotoHandoff, captureAdditionalPhoto, captureAdditionalPhotoHandoff, emailAdditionalPhotoInvite, issueAdditionalPhotoHandoff, listAdditionalAccessPeople, nominateAdditionalAccessPerson, previewAdditionalPhoto, removeAdditionalAccessPerson, reviewAdditionalPhoto, withdrawAdditionalPhoto } from "../../src/lib/additional-access-people";
import { startTenantChallenge, tenantSessionForToken, verifyTenantChallenge } from "../../src/lib/tenant-portal-auth";

test("isolated PostgreSQL private facial photo lifecycle", async t => {
  assert.equal(process.env.MERCHANDISE_DB_TEST, "isolated-ci");
  assert.equal(new URL(process.env.DATABASE_URL!).hostname, "localhost");
  process.env.INTEGRATION_CONFIG_ENCRYPTION_KEY = "ci-facial-photo-key-not-for-production";
  await expireFacialPhotos();
  async function fixture() {
    const key = randomUUID();
    const org = await db.organisation.create({ data: { name: "CI only", slug: key } });
    const facility = await db.facility.create({ data: { organisationId: org.id, name: "CI store", code: key } });
    const user = await db.user.create({ data: { organisationId: org.id, email: `${key}@example.invalid`, name: "CI staff" } });
    const customer = await db.customer.create({ data: { organisationId: org.id, email: `${key}@example.invalid`, emailVerifiedAt: new Date() } });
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
    process.env.FACIAL_ACCESS_POLICIES_JSON = JSON.stringify({ ...JSON.parse(process.env.FACIAL_ACCESS_POLICIES_JSON ?? "{}"), [org.id]: { enabled: true, version: "ci-v1", notice: "Synthetic CI policy only. This does not represent legal approval or a real customer consent.", consentLabel: "Synthetic consent checkbox only", approvalReference: "CI-only", retentionHours: 24, alternativeContact: "CI staff assisted alternative" } });
    const session = { organisationId: org.id, email: customer.email!, customerIds: [customer.id] };
    const image = new File([new Uint8Array(await sharp({ create: { width: 240, height: 320, channels: 3, background: "#808080" } }).png().toBuffer())], "synthetic.png", { type: "image/png" });
    const upload = { reservationId: reservation.id, policyHash: facialPhotoPolicy(org.id)!.hash, consent: true, expectedVersion: 0, image };
    return { org, facility, customer, unit, reservation, account, payment, receipt, scope, session, upload };
  }

  try {
    await t.test("signed staff lease verifies its email on first My STOR24 sign-in", async () => {
      const f = await fixture();
      await db.customer.update({ where: { id: f.customer.id }, data: { emailVerifiedAt: null } });
      const old = { provider: process.env.EMAIL_PROVIDER, secret: process.env.AUTH_SECRET, key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM };
      Object.assign(process.env, { EMAIL_PROVIDER: "resend", AUTH_SECRET: "synthetic-only-tenant-auth-secret-20261113", RESEND_API_KEY: "synthetic", EMAIL_FROM: "Synthetic <test@example.invalid>" });
      let code = "";
      const transport = t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
        code = JSON.parse(String(init?.body)).text.match(/\b\d{6}\b/)?.[0] ?? "";
        return Response.json({ id: "synthetic" });
      });
      try {
        const unsignedChallenge = await startTenantChallenge(f.org.slug, f.customer.email!);
        assert.equal(code, "", "an unverified email without a signed staff lease receives no code");
        assert.deepEqual((await db.tenantPortalChallenge.findUniqueOrThrow({ where: { id: unsignedChallenge } })).customerIds, []);
        await db.tenancy.create({ data: { facilityId: f.facility.id, customerId: f.customer.id, accountId: f.account.id, status: "DRAFT", startDate: new Date(), documents: { create: { type: "LEASE_AGREEMENT", provider: "BLENDSIGN", status: "SIGNED", storageKey: "synthetic-only", externalId: randomUUID(), signedAt: new Date() } } } });
        const challenge = await startTenantChallenge(f.org.slug, f.customer.email!);
        assert.match(code, /^\d{6}$/);
        assert.equal((await db.customer.findUniqueOrThrow({ where: { id: f.customer.id } })).emailVerifiedAt, null);
        await assert.rejects(verifyTenantChallenge(challenge, "000000"), /TENANT_INVALID_CODE/);
        const token = await verifyTenantChallenge(challenge, code);
        assert.ok((await db.customer.findUniqueOrThrow({ where: { id: f.customer.id } })).emailVerifiedAt);
        assert.deepEqual((await tenantSessionForToken(token)).customerIds, [f.customer.id]);
      } finally {
        transport.mock.restore();
        for (const [name, value] of Object.entries({ EMAIL_PROVIDER: old.provider, AUTH_SECRET: old.secret, RESEND_API_KEY: old.key, EMAIL_FROM: old.from })) {
          if (value === undefined) delete process.env[name]; else process.env[name] = value;
        }
      }
    });
    await t.test("additional nominations are booking-scoped and do not grant access", async () => {
      const f = await fixture();
      const other = await fixture();
      const one = await nominateAdditionalAccessPerson(f.session, f.reservation.id, "First Person");
      const two = await nominateAdditionalAccessPerson(f.session, f.reservation.id, "Second Person");
      assert.deepEqual(new Set((await listAdditionalAccessPeople(f.session, f.reservation.id)).map(person => person.id)), new Set([one.id, two.id]));
      await assert.rejects(listAdditionalAccessPeople(other.session, f.reservation.id), /TENANT_NOT_FOUND/);
      await assert.rejects(removeAdditionalAccessPerson(other.session, f.reservation.id, one.id), /TENANT_NOT_FOUND/);
      const sameOrgOther = await db.customer.create({ data: { organisationId: f.org.id, email: randomUUID() + "@example.invalid", emailVerifiedAt: new Date() } });
      const sameOrgSession = { organisationId: f.org.id, email: sameOrgOther.email!, customerIds: [sameOrgOther.id] };
      await assert.rejects(listAdditionalAccessPeople(sameOrgSession, f.reservation.id), /TENANT_NOT_FOUND/);
      await assert.rejects(nominateAdditionalAccessPerson(sameOrgSession, f.reservation.id, "Unauthorised"), /TENANT_NOT_FOUND/);
      await assert.rejects(nominateAdditionalAccessPerson(f.session, f.reservation.id, " "), /PERSON_INVALID/);
      await removeAdditionalAccessPerson(f.session, f.reservation.id, one.id);
      assert.deepEqual((await listAdditionalAccessPeople(f.session, f.reservation.id)).map(person => person.id), [two.id]);
      assert.equal(await db.biometricEnrollment.count({ where: { customerId: f.customer.id } }), 0);
      assert.equal(await db.facialPhotoSubmission.count({ where: { reservationId: f.reservation.id } }), 0);
    });
    await t.test("additional photos require separate policy, consent and reviewed per-person records", async () => {
      const f = await fixture(), other = await fixture();
      const one = await nominateAdditionalAccessPerson(f.session, f.reservation.id, "First Person");
      const two = await nominateAdditionalAccessPerson(f.session, f.reservation.id, "Second Person");
      const image = f.upload.image;
      await assert.rejects(captureAdditionalPhoto(f.scope, { id: one.id, version: 0, policyHash: "", consent: true, identityConfirmed: true, image }), /PHOTO_POLICY_PENDING/);
      const syntheticAdditionalPolicy = { enabled: true, version: "ci", notice: "Synthetic additional person policy, not legal approval or real consent.", consentLabel: "Synthetic person consent for test", approvalReference: "CI-only", retentionHours: 24 };
      process.env.ADDITIONAL_ACCESS_POLICIES_JSON = JSON.stringify({ [f.org.id]: syntheticAdditionalPolicy, [other.org.id]: syntheticAdditionalPolicy });
      const policy = additionalPersonPolicy(f.org.id)!;
      await assert.rejects(captureAdditionalPhoto(f.scope, { id: one.id, version: 0, policyHash: policy.hash, consent: false, identityConfirmed: true, image }), /PHOTO_CONSENT_REQUIRED/);
      await assert.rejects(captureAdditionalPhoto(f.scope, { id: one.id, version: 0, policyHash: policy.hash, consent: true, identityConfirmed: false, image }), /PHOTO_IDENTITY_REQUIRED/);
      await assert.rejects(issueAdditionalPhotoHandoff(other.scope, two.id, 0, true), /NOT_FOUND/);
      await assert.rejects(issueAdditionalPhotoHandoff(f.scope, two.id, 0, false), /PHOTO_IDENTITY_REQUIRED/);
      const expiredHandoff = await issueAdditionalPhotoHandoff(f.scope, two.id, 0, true);
      await db.additionalPhotoHandoff.updateMany({ where: { personId: two.id }, data: { expiresAt: new Date(0) } });
      await assert.rejects(additionalPhotoHandoff(expiredHandoff.token), /PHOTO_CHANGED/);
      const handoff = await issueAdditionalPhotoHandoff(f.scope, two.id, 0, true);
      assert.equal((await additionalPhotoHandoff(handoff.token)).name, "Second Person");
      await assert.rejects(captureAdditionalPhotoHandoff(handoff.token, { policyHash: policy.hash, consent: false, image }), /PHOTO_CONSENT_REQUIRED/);
      await captureAdditionalPhotoHandoff(handoff.token, { policyHash: policy.hash, consent: true, image });
      assert.equal((await db.additionalAccessPerson.findUniqueOrThrow({ where: { id: two.id } })).status, "WAITING_REVIEW");
      await assert.rejects(captureAdditionalPhotoHandoff(handoff.token, { policyHash: policy.hash, consent: true, image }), /PHOTO_CHANGED/);
      await assert.rejects(additionalPhotoHandoff(handoff.token), /PHOTO_CHANGED/);
      await captureAdditionalPhoto(f.scope, { id: one.id, version: 0, policyHash: policy.hash, consent: true, identityConfirmed: true, image });
      await assert.rejects(previewAdditionalPhoto(other.scope, one.id, 1), /NOT_FOUND/);
      await assert.rejects(reviewAdditionalPhoto(f.scope, one.id, 1, "APPROVE"), /PHOTO_PREVIEW_REQUIRED/);
      await previewAdditionalPhoto(f.scope, one.id, 1);
      await reviewAdditionalPhoto(f.scope, one.id, 1, "APPROVE");
      await assert.rejects(withdrawAdditionalPhoto(other.scope, one.id, 1), /NOT_FOUND/);
      const withdrawnHandoff = await issueAdditionalPhotoHandoff(f.scope, one.id, 1, true);
      await withdrawAdditionalPhoto(f.scope, one.id, 1);
      await assert.rejects(additionalPhotoHandoff(withdrawnHandoff.token), /PHOTO_CHANGED/);
      assert.equal((await db.additionalAccessPerson.findUniqueOrThrow({ where: { id: one.id } })).encryptedImage, null);
      await captureAdditionalPhoto(f.scope, { id: one.id, version: 1, policyHash: policy.hash, consent: true, identityConfirmed: true, image });
      assert.equal(await db.auditEvent.count({ where: { entityId: one.id, action: "additional_access.photo_captured" } }), 2);
      await removeAdditionalAccessPerson(f.session, f.reservation.id, one.id);
      const removed = await db.additionalAccessPerson.findUniqueOrThrow({ where: { id: one.id } });
      assert.equal(removed.encryptedImage, null);
      assert.equal((await db.additionalAccessPerson.findUniqueOrThrow({ where: { id: two.id } })).status, "WAITING_REVIEW");
      await db.additionalAccessPerson.update({ where: { id: two.id }, data: { expiresAt: new Date(0) } });
      await expireFacialPhotos();
      assert.equal((await db.additionalAccessPerson.findUniqueOrThrow({ where: { id: two.id } })).encryptedImage, null);
      assert.equal(await db.biometricEnrollment.count({ where: { customerId: f.customer.id } }), 0);
      delete process.env.ADDITIONAL_ACCESS_POLICIES_JSON;
    });

    await t.test("emailed photo invites are single-use, scoped and require staff identity verification", async () => {
      const f = await fixture(), other = await fixture();
      const person = await nominateAdditionalAccessPerson(f.session, f.reservation.id, "Warehouse Manager");
      const policy = { enabled: true, version: "ci-invite", notice: "Synthetic remote capture notice for isolated CI only, never a production policy.", consentLabel: "I agree to the synthetic photo test", approvalReference: "CI", retentionHours: 24 };
      const policyEnv = process.env.ADDITIONAL_ACCESS_POLICIES_JSON;
      const mailEnv = { AUTH_SECRET: process.env.AUTH_SECRET, EMAIL_PROVIDER: process.env.EMAIL_PROVIDER, RESEND_API_KEY: process.env.RESEND_API_KEY, EMAIL_FROM: process.env.EMAIL_FROM, APP_URL: process.env.APP_URL };
      Object.assign(process.env, { AUTH_SECRET: "synthetic-only-invite-auth-secret-20261201", EMAIL_PROVIDER: "resend", RESEND_API_KEY: "synthetic", EMAIL_FROM: "Synthetic <test@example.invalid>", APP_URL: "https://portal.stor24.co.za" });
      const sent: { to: string; token: string }[] = [];
      let deliveryFails = false;
      const transport = t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
        const mail = JSON.parse(String(init?.body));
        sent.push({ to: mail.to, token: mail.text.match(/\/access\/capture\/([A-Za-z0-9_-]{43})/)?.[1] ?? "" });
        return Response.json({ id: "synthetic" }, { status: deliveryFails ? 503 : 200 });
      });
      const recipient = "manager@example.invalid";
      const invite = () => emailAdditionalPhotoInvite(f.session, f.reservation.id, person.id, recipient);
      try {
        process.env.ADDITIONAL_ACCESS_POLICIES_JSON = JSON.stringify({ [f.org.id]: policy });
        await assert.rejects(invite(), /PHOTO_INVITE_UNAVAILABLE/);
        process.env.ADDITIONAL_ACCESS_POLICIES_JSON = JSON.stringify({ [f.org.id]: { ...policy, allowEmailInvites: true } });
        await assert.rejects(emailAdditionalPhotoInvite(other.session, f.reservation.id, person.id, recipient), /TENANT_NOT_FOUND/);
        const unrelated = await nominateAdditionalAccessPerson(other.session, other.reservation.id, "Someone Else");
        await assert.rejects(emailAdditionalPhotoInvite(f.session, f.reservation.id, unrelated.id, recipient), /PHOTO_CHANGED/);
        assert.equal(sent.length, 0);

        deliveryFails = true;
        await assert.rejects(invite(), /PHOTO_INVITE_DELIVERY_FAILED/);
        await assert.rejects(additionalPhotoHandoff(sent[0].token), /PHOTO_CHANGED/);
        deliveryFails = false;
        await invite();
        const first = sent[1].token;
        assert.equal(sent[1].to, recipient);
        assert.equal((await additionalPhotoHandoff(first)).emailInvite, true);
        await invite();
        await assert.rejects(additionalPhotoHandoff(first), /PHOTO_CHANGED/);

        const token = sent[2].token;
        const view = await additionalPhotoHandoff(token);
        assert.equal(view.name, "Warehouse Manager");
        const upload = { policyHash: view.policyHash, consent: true, image: f.upload.image };
        await assert.rejects(captureAdditionalPhotoHandoff(token, { ...upload, consent: false }), /PHOTO_CONSENT_REQUIRED/);
        const results = await Promise.allSettled([captureAdditionalPhotoHandoff(token, upload), captureAdditionalPhotoHandoff(token, upload)]);
        assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
        await assert.rejects(additionalPhotoHandoff(token), /PHOTO_CHANGED/);
        const photo = await db.additionalAccessPerson.findUniqueOrThrow({ where: { id: person.id } });
        assert.equal(photo.status, "WAITING_REVIEW");
        assert.equal(photo.photoFromInvite, true);
        assert.ok(photo.encryptedImage);
        await previewAdditionalPhoto(f.scope, person.id, 1);
        await assert.rejects(reviewAdditionalPhoto(f.scope, person.id, 1, "APPROVE"), /PHOTO_INVITE_IDENTITY_REQUIRED/);
        await reviewAdditionalPhoto(f.scope, person.id, 1, "APPROVE", true);
        assert.equal(await db.biometricEnrollment.count({ where: { customerId: f.customer.id } }), 0);

        const cancelled = await nominateAdditionalAccessPerson(f.session, f.reservation.id, "Cancelled Person");
        await emailAdditionalPhotoInvite(f.session, f.reservation.id, cancelled.id, recipient);
        await removeAdditionalAccessPerson(f.session, f.reservation.id, cancelled.id);
        await assert.rejects(additionalPhotoHandoff(sent[3].token), /PHOTO_CHANGED/);
        const expired = await nominateAdditionalAccessPerson(f.session, f.reservation.id, "Expired Person");
        await emailAdditionalPhotoInvite(f.session, f.reservation.id, expired.id, recipient);
        await db.additionalPhotoHandoff.updateMany({ where: { personId: expired.id }, data: { expiresAt: new Date(0) } });
        await assert.rejects(additionalPhotoHandoff(sent[4].token), /PHOTO_CHANGED/);
      } finally {
        transport.mock.restore();
        for (const [name, value] of Object.entries({ ...mailEnv, ADDITIONAL_ACCESS_POLICIES_JSON: policyEnv })) {
          if (value === undefined) delete process.env[name]; else process.env[name] = value;
        }
      }
    });

    await t.test("unpaid photo trial is confined to one signed BlendSign tenancy and expires", async () => {
      const f = await fixture();
      const another = await db.reservation.create({ data: { facilityId: f.facility.id, customerId: f.customer.id, unitId: f.unit.id, quotedRate: 100, intendedMoveIn: new Date(), status: "ACTIVE" } });
      const person = await nominateAdditionalAccessPerson(f.session, f.reservation.id, "Trial Person");
      const otherPerson = await nominateAdditionalAccessPerson(f.session, another.id, "Other Person");
      await db.ledgerEntry.delete({ where: { id: f.receipt.id } });
      await db.payment.delete({ where: { id: f.payment.id } });
      await db.publicReservationLease.delete({ where: { reservationId: f.reservation.id } });
      const tenancy = await db.tenancy.create({ data: { facilityId: f.facility.id, customerId: f.customer.id, accountId: f.account.id, status: "DRAFT", startDate: new Date(), occupancies: { create: { unitId: f.unit.id, status: "PENDING", startDate: new Date(), monthlyRate: 100, accessState: "PENDING" } }, documents: { create: { type: "LEASE_AGREEMENT", storageKey: "ci", provider: "BLENDSIGN", status: "PENDING", externalId: randomUUID() } } } });
      await db.reservation.update({ where: { id: f.reservation.id }, data: { status: "CONVERTED", convertedTenancyId: tenancy.id } });
      const policy = { enabled: true, version: "ci-trial", notice: "Synthetic photo-only trial notice. No provider enrolment or real customer consent is involved.", consentLabel: "I agree to the synthetic photo-only trial", approvalReference: "CI trial only", retentionHours: 1, trialReservationId: f.reservation.id, trialEndsAt: new Date(Date.now() + 3600000).toISOString() };
      process.env.ADDITIONAL_ACCESS_POLICIES_JSON = JSON.stringify({ [f.org.id]: policy });
      await assert.rejects(issueAdditionalPhotoHandoff(f.scope, otherPerson.id, 0, true), /PHOTO_POLICY_PENDING/);
      await assert.rejects(issueAdditionalPhotoHandoff(f.scope, person.id, 0, true), /PHOTO_BOOKING_NOT_READY/);
      await db.document.updateMany({ where: { tenancyId: tenancy.id }, data: { status: "SIGNED", signedAt: new Date() } });
      const handoff = await issueAdditionalPhotoHandoff(f.scope, person.id, 0, true);
      assert.equal((await additionalPhotoHandoff(handoff.token)).name, "Trial Person");
      await db.document.updateMany({ where: { tenancyId: tenancy.id }, data: { status: "PENDING" } });
      await assert.rejects(additionalPhotoHandoff(handoff.token), /PHOTO_BOOKING_NOT_READY/);
      await db.document.updateMany({ where: { tenancyId: tenancy.id }, data: { status: "SIGNED" } });
      await captureAdditionalPhotoHandoff(handoff.token, { policyHash: additionalPersonPolicy(f.org.id)!.hash, consent: true, image: f.upload.image });
      assert.equal((await db.additionalAccessPerson.findUniqueOrThrow({ where: { id: person.id } })).status, "WAITING_REVIEW");
      process.env.ADDITIONAL_ACCESS_POLICIES_JSON = JSON.stringify({ [f.org.id]: { ...policy, trialEndsAt: new Date(Date.now() - 1000).toISOString() } });
      assert.equal(additionalPersonPolicy(f.org.id), null);
      delete process.env.ADDITIONAL_ACCESS_POLICIES_JSON;
    });
    await t.test("owner switch is shared, pinned, audited; tenancy retention and deletion continue while off", async () => {
      const f=await fixture();
      const role=await db.role.create({data:{organisationId:f.org.id,name:"Organisation owner",permissions:["*"]}});
      await db.roleAssignment.create({data:{userId:f.scope.userId,roleId:role.id}});
      await db.moveInTrainingControl.create({data:{organisationId:f.org.id,controllerUserId:f.scope.userId}});
      const other=await db.user.create({data:{organisationId:f.org.id,email:randomUUID()+"@example.invalid",name:"Another owner",roleAssignments:{create:{roleId:role.id}}}});
      assert.equal((await photoControlSnapshot(f.org.id,other.id)).canToggle,false);
      await assert.rejects(setPhotoCollection(other.id,true,0),/FORBIDDEN/);
      await setPhotoCollection(f.scope.userId,true,0);
      assert.equal((await photoControlSnapshot(f.org.id,other.id)).enabled,true);
      await assert.rejects(setPhotoCollection(f.scope.userId,false,0),/PHOTO_CONTROL_CHANGED/);
      const policy=await resolvedPhotoPolicy(db,f.org.id);
      const photo=await submitTenantPhoto(f.session,{...f.upload,policyHash:policy!.hash});
      assert.equal(photo.expiresAt,null);
      await setPhotoCollection(f.scope.userId,false,1);
      assert.equal((await tenantPhotoStatus(f.session,f.reservation.id)).available,false);
      await assert.rejects(submitTenantPhoto(f.session,{...f.upload,policyHash:policy!.hash,expectedVersion:1}),/PHOTO_POLICY_PENDING/);
      assert.equal((await resolvedPhotoPolicy(db,f.org.id))!.hash,policy!.hash);
      await previewFacialPhoto(f.scope,photo.id,1);
      await reviewFacialPhoto(f.scope,photo.id,1,"APPROVE");
      assert.equal((await getReservationMoveInReadiness(f.scope,f.reservation.id)).ready,true);
      const moved=await confirmReservationMoveIn(f.scope,f.reservation.id);
      await db.reservation.update({where:{id:f.reservation.id},data:{holdExpiresAt:new Date(0)}});
      await expireFacialPhotos();
      assert.ok((await db.facialPhotoSubmission.findUniqueOrThrow({where:{id:photo.id}})).encryptedImage);
      await db.tenancy.update({where:{id:moved.tenancyId},data:{status:"CLOSED"}});
      await expireFacialPhotos();
      assert.equal((await db.facialPhotoSubmission.findUniqueOrThrow({where:{id:photo.id}})).encryptedImage,null);
      assert.equal(await db.auditEvent.count({where:{organisationId:f.org.id,action:{in:["facial_photo.collection_enabled","facial_photo.collection_disabled"]}}}),2);
      await db.roleAssignment.deleteMany({where:{userId:f.scope.userId}});
      await assert.rejects(setPhotoCollection(f.scope.userId,true,2),/FORBIDDEN/);
    });
    await t.test("handover requires current staff approval and leaves blocked bookings untouched", async () => {
      const f = await fixture();
      async function blocked() {
        const readiness = await getReservationMoveInReadiness(f.scope, f.reservation.id);
        assert.equal(readiness.ready, false);
        assert.ok(readiness.blockers.some(value => value.includes("staff-approved access photo")));
        await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
        assert.equal(await db.tenancy.count({ where: { accountId: f.account.id } }), 0);
        assert.equal((await db.unit.findUniqueOrThrow({ where: { id: f.unit.id } })).status, "RESERVED");
        assert.equal(await db.auditEvent.count({ where: { organisationId: f.org.id, action: "tenancy.key_handover_confirmed" } }), 0);
      }
      await blocked();
      const photo = await submitTenantPhoto(f.session, f.upload);
      await blocked();
      await previewFacialPhoto(f.scope, photo.id, 1);
      await reviewFacialPhoto(f.scope, photo.id, 1, "APPROVE");
      const approved = await db.facialPhotoSubmission.findUniqueOrThrow({ where: { id: photo.id } });
      assert.equal((await getReservationMoveInReadiness(f.scope, f.reservation.id)).ready, true);
      for (const change of [{ status: "REJECTED" as const }, { status: "WITHDRAWN" as const }, { expiresAt: new Date(0) }, { encryptedImage: null }, { erasedAt: new Date() }, { reviewedAt: null }, { reviewedById: null }, { policyHash: "old-policy" }]) {
        await db.facialPhotoSubmission.update({ where: { id: photo.id }, data: change });
        await blocked();
        await db.facialPhotoSubmission.update({ where: { id: photo.id }, data: { status: approved.status, expiresAt: approved.expiresAt, encryptedImage: approved.encryptedImage, erasedAt: approved.erasedAt, reviewedAt: approved.reviewedAt, reviewedById: approved.reviewedById, policyHash: approved.policyHash } });
      }
      const policies = process.env.FACIAL_ACCESS_POLICIES_JSON;
      process.env.FACIAL_ACCESS_POLICIES_JSON = "{}";
      await blocked();
      process.env.FACIAL_ACCESS_POLICIES_JSON = policies;
      assert.equal((await getReservationMoveInReadiness(f.scope, f.reservation.id)).ready, true);
    });
    await t.test("private queue, audited preview and reviewed handover create one durable activation request", async () => {
      const f = await fixture();
      const photo = await submitTenantPhoto(f.session, f.upload);
      assert.equal(photo.status, "WAITING_REVIEW");
      assert.equal("encryptedImage" in photo, false);
      assert.equal(JSON.stringify(await listFacialPhotos(f.scope)).includes("encryptedImage"), false);
      assert.equal((await listFacialPhotos(f.scope, f.reservation.id)).length, 1);
      assert.deepEqual(await listFacialPhotos(f.scope, "not-this-booking"), []);
      assert.deepEqual(await listFacialPhotos({ ...f.scope, facilityIds: [] }, f.reservation.id), []);
      assert.equal((await getMoveInProgress(f.scope, f.reservation.id)).photoReviewed, false);
      assert.equal(JSON.stringify(await tenantPhotoStatus(f.session, f.reservation.id)).includes("imageSha256"), false);
      await assert.rejects(reviewFacialPhoto(f.scope, photo.id, 1, "APPROVE"), /PHOTO_PREVIEW_REQUIRED/);
      assert.ok((await previewFacialPhoto(f.scope, photo.id, 1)).length > 100);
      await reviewFacialPhoto(f.scope, photo.id, 1, "APPROVE");
      assert.equal((await getMoveInProgress(f.scope, f.reservation.id)).photoReviewed, true);
      const [a,b] = await Promise.all([confirmReservationMoveIn(f.scope, f.reservation.id), confirmReservationMoveIn(f.scope, f.reservation.id)]);
      assert.equal(a.tenancyId, b.tenancyId);
      const stored = await db.facialPhotoSubmission.findUniqueOrThrow({ where: { id: photo.id } });
      assert.equal(stored.status, "PENDING_PROVIDER"); assert.ok(stored.occupancyId); assert.ok(stored.activationRequestedAt);
      assert.equal((await db.occupancy.findUniqueOrThrow({ where: { id: stored.occupancyId } })).accessState, "PENDING");
      assert.equal(await db.auditEvent.count({ where: { entityId: photo.id, action: "facial_photo.activation_requested" } }), 1);
      assert.equal(await db.biometricEnrollment.count({ where: { customerId: f.customer.id } }), 0);
      await withdrawTenantPhoto(f.session, f.reservation.id, 1);
      const withdrawn = await db.facialPhotoSubmission.findUniqueOrThrow({ where: { id: photo.id } });
      assert.equal(withdrawn.encryptedImage, null); assert.equal(withdrawn.activationRequestedAt, null);
      assert.equal(withdrawn.status, "WITHDRAWN");
    });
    await t.test("another customer, organisation or facility cannot read or submit a photograph", async () => {
      const f = await fixture(), other = await fixture();
      await assert.rejects(submitTenantPhoto(other.session, f.upload), /TENANT_NOT_FOUND/);
      await assert.rejects(submitTenantPhoto({ ...f.session, email: "wrong@example.invalid" }, f.upload), /TENANT_NOT_FOUND/);
      const photo = await submitTenantPhoto(f.session, f.upload);
      await assert.rejects(previewFacialPhoto(other.scope, photo.id, 1), /NOT_FOUND/);
      await assert.rejects(previewFacialPhoto({ ...f.scope, facilityIds: [] }, photo.id, 1), /NOT_FOUND/);
      await assert.rejects(withdrawTenantPhoto(other.session, f.reservation.id, 1), /TENANT_NOT_FOUND/);
      assert.deepEqual(await listFacialPhotos(other.scope), []);
    });
    await t.test("replacement invalidates review and simultaneous submissions cannot overwrite silently", async () => {
      const f = await fixture(), photo = await submitTenantPhoto(f.session, f.upload);
      await previewFacialPhoto(f.scope, photo.id, 1); await reviewFacialPhoto(f.scope, photo.id, 1, "APPROVE");
      const results = await Promise.allSettled([submitTenantPhoto(f.session, { ...f.upload, expectedVersion: 1 }), submitTenantPhoto(f.session, { ...f.upload, expectedVersion: 1 })]);
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
      const stored = await db.facialPhotoSubmission.findUniqueOrThrow({ where: { id: photo.id } });
      assert.equal(stored.version, 2); assert.equal(stored.status, "WAITING_REVIEW"); assert.equal(stored.reviewedAt, null);
      const previousConsent = await db.auditEvent.findFirstOrThrow({ where: { entityId: photo.id, action: "facial_photo.customer_submitted", after: { path: ["version"], equals: 1 } } });
      const evidence = previousConsent.after as { collectionPolicy: { consentLabel: string; approvalReference: string } };
      assert.equal(evidence.collectionPolicy.consentLabel, "Synthetic consent checkbox only");
      assert.equal(evidence.collectionPolicy.approvalReference, "CI-only");
      await assert.rejects(reviewFacialPhoto(f.scope, photo.id, 1, "APPROVE"), /PHOTO_CHANGED/);
      await assert.rejects(reviewFacialPhoto(f.scope, photo.id, 2, "APPROVE"), /PHOTO_PREVIEW_REQUIRED/);
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      assert.equal((await db.facialPhotoSubmission.findUniqueOrThrow({ where: { id: photo.id } })).activationRequestedAt, null);
    });
    await t.test("future move-in may queue a photo but cannot activate; sandbox payments never qualify", async () => {
      const f = await fixture();
      await db.reservation.update({ where: { id: f.reservation.id }, data: { intendedMoveIn: new Date(Date.now() + 86400000) } });
      const photo = await submitTenantPhoto(f.session, f.upload); assert.equal(photo.status, "WAITING_REVIEW");
      await assert.rejects(confirmReservationMoveIn(f.scope, f.reservation.id), /MOVE_IN_NOT_READY/);
      const other = await fixture();
      await db.payment.update({ where: { id: other.payment.id }, data: { status: "TEST_SUCCEEDED" } });
      await assert.rejects(submitTenantPhoto(other.session, other.upload), /PHOTO_BOOKING_NOT_READY/);
      assert.equal(await db.facialPhotoSubmission.count({ where: { reservationId: other.reservation.id } }), 0);
    });
    await t.test("expired, rejected and cancelled submissions lose their ciphertext", async () => {
      const f = await fixture(), photo = await submitTenantPhoto(f.session, f.upload);
      await db.facialPhotoSubmission.update({ where: { id: photo.id }, data: { expiresAt: new Date(Date.now()-1000) } });
      await assert.rejects(previewFacialPhoto(f.scope, photo.id, 1), /PHOTO_CHANGED/);
      await expireFacialPhotos(); assert.equal((await db.facialPhotoSubmission.findUniqueOrThrow({ where: { id: photo.id } })).encryptedImage, null);
      const g = await fixture(), p = await submitTenantPhoto(g.session, g.upload);
      await reviewFacialPhoto(g.scope, p.id, 1, "REJECT");
      assert.equal((await db.facialPhotoSubmission.findUniqueOrThrow({ where: { id: p.id } })).encryptedImage, null);
      const h = await fixture(), q = await submitTenantPhoto(h.session, h.upload);
      await db.reservation.update({ where: { id: h.reservation.id }, data: { status: "CANCELLED" } });
      await expireFacialPhotos(); assert.equal((await db.facialPhotoSubmission.findUniqueOrThrow({ where: { id: q.id } })).encryptedImage, null);
    });
    await t.test("policy changes, missing consent and stopped retention worker fail closed", async () => {
      const f = await fixture();
      await assert.rejects(submitTenantPhoto(f.session, { ...f.upload, consent: false }), /PHOTO_CONSENT_REQUIRED/);
      await assert.rejects(submitTenantPhoto(f.session, { ...f.upload, policyHash: "stale" }), /PHOTO_CONSENT_REQUIRED/);
      await db.facialPhotoMaintenance.update({ where: { id: "expiry" }, data: { completedAt: new Date(Date.now()-2*3600000) } });
      await assert.rejects(submitTenantPhoto(f.session, f.upload), /PHOTO_MAINTENANCE_REQUIRED/);
      await expireFacialPhotos();
      const photo = await submitTenantPhoto(f.session, f.upload);
      process.env.FACIAL_ACCESS_POLICIES_JSON = "{}";
      await assert.rejects(previewFacialPhoto(f.scope, photo.id, 1), /PHOTO_CHANGED/);
      await assert.rejects(submitTenantPhoto(f.session, { ...f.upload, expectedVersion: 1 }), /PHOTO_POLICY_PENDING/);
      await withdrawTenantPhoto(f.session, f.reservation.id, 1);
      assert.equal((await db.facialPhotoSubmission.findUniqueOrThrow({ where: { id: photo.id } })).encryptedImage, null);
    });
    await t.test("a photo submitted after staff handover still requires current review; closed tenancies cannot preview it", async () => {
      const f = await fixture();
      const first = await submitTenantPhoto(f.session, f.upload);
      await previewFacialPhoto(f.scope, first.id, 1);
      await reviewFacialPhoto(f.scope, first.id, 1, "APPROVE");
      const tenancy = await confirmReservationMoveIn(f.scope, f.reservation.id);
      const photo = await submitTenantPhoto(f.session, { ...f.upload, expectedVersion: 1 });
      await previewFacialPhoto(f.scope, photo.id, 2);
      await reviewFacialPhoto(f.scope, photo.id, 2, "APPROVE");
      assert.equal((await db.facialPhotoSubmission.findUniqueOrThrow({ where: { id: photo.id } })).status, "PENDING_PROVIDER");
      await db.tenancy.update({ where: { id: tenancy.tenancyId }, data: { status: "CLOSED" } });
      await assert.rejects(previewFacialPhoto(f.scope, photo.id, 2), /PHOTO_BOOKING_NOT_READY/);
      await expireFacialPhotos();
      assert.equal((await db.facialPhotoSubmission.findUniqueOrThrow({ where: { id: photo.id } })).encryptedImage, null);
    });
  } finally { await db.$disconnect(); }
});
