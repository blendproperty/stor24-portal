import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";

type Row = Record<string, unknown>;
const payloads = [
  { kind: "profile", payload: { domain: "PROGRAM_DEFAULTS", name: "Default", status: "READY", config: { defaults: { Payments: { receiptPrinting: "prompt" } } } } },
  { kind: "integration", payload: { category: "PHONE", provider: "Synthetic", status: "CONFIGURED", config: { notes: "Synthetic" } } },
  { kind: "charge", payload: { code: "TEST", name: "Synthetic charge", amount: 1 } },
  { kind: "discount", payload: { code: "TEST", name: "Synthetic discount", discountType: "FIXED", value: 1, rules: {} } },
];

async function fixture(existing: boolean) {
  const state = { rows: existing ? [{ id: "setting", name: "Original" }] as Row[] : [] as Row[], audits: [] as Row[], failAudit: true, allowed: true, owner: false, facilityExists: true };
  const client = (data: typeof state) => {
    const delegate = {
      findFirst: async () => data.rows[0] ?? null,
      create: async ({ data: input }: { data: Row }) => { const saved = { id: "setting", ...input }; data.rows.push(saved); return saved; },
      update: async ({ data: input }: { data: Row }) => { const saved = { ...data.rows[0], ...input }; data.rows[0] = saved; return saved; },
      upsert: async ({ create, update }: { create: Row; update: Row }) => {
        const saved = data.rows.length ? { ...data.rows[0], ...update } : { id: "setting", ...create }; data.rows.splice(0, data.rows.length, saved); return saved;
      },
    };
    return { configurationProfile: delegate, integrationConnection: delegate, chargeDefinition: delegate, discountPlan: delegate, auditEvent: { create: async ({ data: input }: { data: Row }) => { if (state.failAudit) throw Error("SYNTHETIC_AUDIT_FAILURE"); data.audits.push(input); return input; } } };
  };
  const database = { ...client(state), facility: { findFirst: async () => state.facilityExists ? { id: "facility" } : null }, $transaction: async (callback: (tx: ReturnType<typeof client>) => Promise<unknown>) => {
    const pending = structuredClone(state); const result = await callback(client(pending)); state.rows = pending.rows; state.audits = pending.audits; return result;
  } };
  const output = await build({ entryPoints: ["src/app/api/v1/configuration/route.ts"], bundle: true, write: false, platform: "node", format: "cjs", packages: "external", plugins: [{ name: "synthetic-configuration", setup(b) {
    b.onResolve({ filter: /^@\/lib\/(db|auth-guards)$/ }, a => ({ path: a.path, namespace: "fixture" }));
    b.onLoad({ filter: /.*/, namespace: "fixture" }, a => ({ contents: a.path.endsWith("/db") ? "export const db=__db;" : "export const requireSession=async()=>{throw Error('Unexpected fixture session read')};export const requirePermission=async()=>{if(!__state.allowed)throw Error('FORBIDDEN');return {organisationId:'org',user:{id:'actor',roleAssignments:__state.owner?[{facilityId:null,role:{name:'Organisation owner',permissions:[]}}]:[]},allowedFacilityIds:null}}; export const authErrorResponse=e=>Response.json({error:e.message},{status:['FORBIDDEN','FACILITY_FORBIDDEN'].includes(e.message)?403:500});" }));
  } }] });
  const loaded = { exports: {} as { PUT: (request: Request) => Promise<Response> } };
  new Function("require", "module", "exports", "__db", "__state", output.outputFiles[0].text)(createRequire(import.meta.url), loaded, loaded.exports, database, state);
  return { state, send: (body: unknown, origin = "https://example.invalid") => loaded.exports.PUT(new Request("https://example.invalid/api/v1/configuration", { method: "PUT", headers: { origin }, body: JSON.stringify(body) })) };
}

test("configuration saves roll back when their audit fails, then recover with one audit", async () => {
  for (const body of payloads) for (const existing of [false, true]) {
    const f = await fixture(existing); const before = structuredClone(f.state.rows);
    assert.equal((await f.send(body)).status, 500);
    assert.deepEqual(f.state.rows, before, `${body.kind} must roll back ${existing ? "update" : "create"}`);
    assert.equal(f.state.audits.length, 0);
    f.state.failAudit = false;
    const response = await f.send(body); assert.equal(response.status, 200);
    assert.equal(f.state.rows.length, 1); assert.equal(f.state.audits.length, 1);
    assert.deepEqual((await response.json()).data, JSON.parse(JSON.stringify(f.state.rows[0])));
    assert.equal(f.state.audits[0].actorId, "actor"); assert.equal(f.state.audits[0].organisationId, "org");
  }
});

test("denied and dedicated-provider configuration paths never write", async () => {
  const f = await fixture(false); f.state.failAudit = false; f.state.allowed = false;
  assert.equal((await f.send(payloads[0])).status, 403);
  f.state.allowed = true;
  assert.equal((await f.send({ kind: "integration", payload: { category: "ACCESS_CONTROL", provider: "HIKCENTRAL", config: {} } })).status, 400);
  assert.equal((await f.send({ kind: "unsupported" })).status, 400);
  assert.equal((await f.send({ kind: "profile", payload: { domain: "OPERATIONS_ALERTS", name: "Operations alert recipients", status: "ACTIVE", config: {} } })).status, 400);
  for (const domain of ["NETCASH_DEBICHECK_TEMPLATE", "NETCASH_DEBICHECK_REQUEST"]) assert.equal((await f.send({ kind: "profile", payload: { domain, name: "Forged reviewed record", status: "REVIEWED", config: {} } })).status, 400);
  assert.equal(f.state.rows.length, 0); assert.equal(f.state.audits.length, 0);
});

test("invoice banking requires an owner, a same-origin request and valid scoped details", async () => {
  const f = await fixture(false);
  const banking = { bankName: "Fixture Bank", accountName: "Fixture Store", accountNumber: "01234567", branchCode: "000001", swift: "" };
  const issuer = { companyName: "Fixture Store (Pty) Ltd", registrationNumber: "2026/123456/07", vatNumber: "", addressLines: ["1 Test Street"] };
  const payload = { facilityId: "csynthetic1234567890123456", domain: "BANKING_ACCOUNTING", name: "Default", status: "READY", config: { banking, issuer } };
  const send = (data = payload, origin?: string) => f.send({ kind: "profile", payload: data }, origin);
  assert.equal((await send()).status, 403);
  f.state.owner = true;
  assert.equal((await send(payload, "https://other.invalid")).status, 403);
  assert.equal((await send({ ...payload, config: { issuer, banking: { ...banking, branchCode: "wrong" } } })).status, 422);
  assert.equal((await send({ ...payload, config: { banking, issuer: { ...issuer, registrationNumber: "" } } })).status, 422);
  f.state.facilityExists = false;
  assert.equal((await send()).status, 403);
  f.state.facilityExists = true;
  assert.equal((await send()).status, 500);
  assert.equal(f.state.rows.length, 0);
  f.state.failAudit = false;
  assert.equal((await send()).status, 200);
  assert.deepEqual(f.state.rows[0].config, { banking, issuer });
  assert.equal(f.state.audits.length, 1);
  assert.doesNotMatch(JSON.stringify(f.state.audits), /01234567/);
});
