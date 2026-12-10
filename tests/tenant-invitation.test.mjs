import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { z } from "zod";

const source = ts.transpileModule(readFileSync("src/app/api/v1/accounts/[id]/invitation/route.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const email = "tenant@example.invalid";
const phone = "+27000000000";
const attemptId = "83c40c92-5a9f-4c2b-af2b-7846f2a8e63b";

function fixture() {
  const state = { calls: [], permissions: [], blocked: false, eligible: true, emailFailure: false };
  const route = {};
  const imports = {
    zod: { z },
    "@/lib/auth-guards": { authErrorResponse: () => new Response(null, { status: 403 }) },
    "@/lib/db": { db: { tenancy: { findFirst: async ({ where }) => {
      state.where = where;
      return state.eligible ? { facilityId: "store", customer: { email, phone, communicationConsent: { whatsapp: true } } } : null;
    } } } },
    "@/lib/integrations/twilio-provider": { normalizeTwilioRecipient: phone => phone },
    "@/lib/request-security": { sameOrigin: () => true, rateLimit: async () => false },
    "@/lib/scope": {
      facilityWhere: scope => ({ id: scope.facility }),
      requirePermissionScope: async permission => {
        state.permissions.push(permission);
        return { organisationId: "org", userId: "staff", facility: permission };
      },
    },
    "@/lib/tenant-portal-response": { tenantPrivateHeaders: { "Cache-Control": "private, no-store" } },
    "@/lib/tenant-welcome-email": { sendTenantWelcome: async (...args) => {
      state.calls.push(["email", args]);
      if (state.emailFailure) throw new Error("simulated uncertain transport");
      return "sent";
    } },
    "@/lib/tenant-welcome-source": { invitedTenancy: { status: { in: ["ACTIVE", "NOTICE_GIVEN"] } } },
    "@/lib/tenant-invitation-whatsapp": {
      tenantInvitationWhatsAppBlock: () => state.blocked ? "No WhatsApp consent or approved template." : null,
    },
    "@/lib/whatsapp": {
      sendWhatsAppTemplate: async input => { state.calls.push(["whatsapp", input]); return { ok: true }; },
    },
  };
  runInNewContext(source, { exports: route, require: name => imports[name], Request, Response, SyntaxError, Error });
  return {
    state,
    post: (channel, changes) => route.POST(new Request("https://example.invalid/invite", {
      method: "POST", body: JSON.stringify({ customerId: "tenant", channel, email, phone, attemptId, ...changes }),
    }), { params: Promise.resolve({ id: "account" }) }),
  };
}

test("tenant invitation binds the account, store and saved contacts and reports both channel results", async () => {
  const { state, post } = fixture();
  state.emailFailure = true;
  const response = await post("both");
  assert.equal(response.status, 200);
  assert.match((await response.json()).message, /Email delivery could not be confirmed.*WhatsApp accepted/);
  assert.equal(state.where.accountId, "account");
  assert.equal(state.where.account.customerId, "tenant");
  assert.deepEqual(state.permissions, ["operations.view", "billing.documents.send", "operations.manage"]);
  assert.equal(state.where.AND[2].facility.id, "operations.manage");
  assert.equal(state.calls[0][1][2].staffInviteEmail, email);
  assert.equal(state.calls[1][1].recipient, phone);
  assert.equal(state.calls[1][1].messageType, "TENANT_PORTAL_INVITATION");
  assert.equal(state.calls[1][1].idempotencyKey, `tenant-portal-invitation:account:${attemptId}`);
});

test("changed recipients, ineligible stores and unavailable WhatsApp block provider sends", async () => {
  const { state, post } = fixture();
  assert.equal((await post("both", { phone: "+27999999999" })).status, 409);
  assert.equal((await post("email", { email: "other@example.invalid" })).status, 409);
  state.eligible = false;
  assert.equal((await post("email")).status, 404);
  state.eligible = true;
  state.blocked = true;
  assert.equal((await post("both")).status, 409);
  assert.equal(state.calls.length, 0);
  assert.equal((await post("email")).status, 200);
  assert.deepEqual(state.calls.map(([channel]) => channel), ["email"]);
  state.blocked = false;
  state.calls.length = 0;
  assert.equal((await post("whatsapp")).status, 200);
  assert.deepEqual(state.calls.map(([channel]) => channel), ["whatsapp"]);
});
