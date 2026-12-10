import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { z } from "zod";

const routeSource = ts.transpileModule(readFileSync("src/app/api/v1/communications/test-mystor/route.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const email = "owner@example.invalid";
const phone = "+27820008120";
const contentSid = "HX" + "a".repeat(32);

function fixture() {
  const state = { owner: true, sameOrigin: true, limited: false, emailFailure: false, contacts: [{ phone }, { phone }], sends: [], writes: [] };
  const route = {};
  const imports = {
    zod: { z },
    "node:crypto": { randomUUID: () => "test-id" },
    "@/lib/auth-guards": {
      requireOwner: async () => {
        if (!state.owner) throw new Error("FORBIDDEN");
        return { user: { id: "owner", name: "Example Owner", organisationId: "org", email } };
      },
      authErrorResponse: () => new Response(null, { status: 403 }),
    },
    "@/lib/db": { db: {
      customer: { findMany: async ({ where }) => {
        assert.equal(where.organisationId, "org");
        assert.equal(where.email.equals, email);
        return state.contacts;
      } },
      organisation: { findUniqueOrThrow: async () => ({ slug: "stor24" }) },
      communicationLog: {
        create: async ({ data }) => { state.writes.push(data); return { id: data.channel, ...data }; },
        update: async ({ data }) => { state.writes.push(data); },
      },
      auditEvent: { create: async ({ data }) => { state.writes.push(data); } },
      $transaction: async writes => Promise.all(writes),
    } },
    "@/lib/email": { emailProvider: () => ({ send: async message => {
      state.sends.push([message.to, message.dlp.approvedRecipient]);
      if (state.emailFailure) throw new Error("uncertain");
    } }) },
    "@/lib/integrations/twilio-provider": {
      normalizeTwilioRecipient: number => number,
      TwilioWhatsAppProvider: class {
        async sendTemplate(number, sid, variables) {
          state.sends.push([number, sid, Object.keys(variables).length]);
          return { ok: true, providerReference: "SM-test" };
        }
      },
    },
    "@/lib/request-security": { privacyHash: value => "hash:" + value, sameOrigin: () => state.sameOrigin, rateLimit: async () => state.limited },
    "@/lib/tenant-portal-response": { tenantPrivateHeaders: { "Cache-Control": "private, no-store" } },
    "@/lib/tenant-welcome-email": { tenantWelcomeMessage: (name, slug, to, staff) => {
      assert.deepEqual([name, slug, to, staff], ["Example", "stor24", email, true]);
      return { to };
    } },
    "@/lib/whatsapp": { WHATSAPP_TEMPLATE_ENV: { TENANT_PORTAL_INVITATION: "CONTENT_SID" } },
  };
  runInNewContext(routeSource, { exports: route, require: name => imports[name], Response,
    process: { env: { CONTENT_SID: contentSid, TWILIO_ACCOUNT_SID: "account", TWILIO_AUTH_TOKEN: "token", TWILIO_WHATSAPP_FROM: "sender" } },
  });
  return { state, post: (changes = {}) => route.POST(new Request("https://example.invalid/test", {
    method: "POST", body: JSON.stringify({ mobileEnding: "8120", consent: true, ...changes }),
  })) };
}

test("owner preview uses the live message templates and isolates its audit from customer records", async () => {
  const { post, state } = fixture();
  state.emailFailure = true;
  const result = await post();
  assert.deepEqual(await result.json(), { data: { emailAccepted: false, whatsappAccepted: true } });
  assert.deepEqual(state.sends, [[email, email], [phone, contentSid, 0]]);
  assert.equal(state.writes[1].recipientHash, "hash:owner-mystor-test:" + phone);
  assert.equal(state.writes[1].customerId, undefined);
  assert.equal(state.writes[4].providerRef, "SM-test");
});

test("owner, origin, consent, exact mobile, opt-out, and cooldown are checked before sends", async () => {
  const { post, state } = fixture();
  state.owner = false;
  assert.equal((await post()).status, 403);
  state.owner = true;
  state.sameOrigin = false;
  assert.equal((await post()).status, 403);
  state.sameOrigin = true;
  assert.equal((await post({ consent: false })).status, 422);
  assert.equal((await post({ phone: "+27821118120" })).status, 422);
  assert.equal((await post({ mobileEnding: "0000" })).status, 409);
  state.contacts = [{ phone }, { phone: "+27821118120" }];
  assert.equal((await post()).status, 409);
  state.contacts = [{ phone, communicationConsent: { optedOutAt: "2026-12-01" } }];
  assert.equal((await post()).status, 409);
  state.contacts = [{ phone }];
  state.limited = true;
  assert.equal((await post()).status, 429);
  assert.deepEqual(state.sends, []);
  assert.deepEqual(state.writes, []);
});
