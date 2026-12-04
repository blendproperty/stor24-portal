import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { build } from "esbuild";

test("reply draft endpoint checks Midpoint scope, staff access and generation limit", async () => {
  const fixture = { denied: "", missing: false, closed: false, limited: false, calls: [] as string[], inputs: [] as unknown[] };
  const output = await build({
    entryPoints: ["src/app/api/v1/leads/[id]/reply-draft/route.ts"],
    bundle: true, write: false, platform: "node", format: "cjs", packages: "external",
    plugins: [{ name: "midpoint-draft-fixture", setup(builder) {
      builder.onResolve({ filter: /^@\/lib\/(scope|db|request-security)$/ }, result => ({ path: result.path, namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, result => ({ contents: result.path.endsWith("/scope") ? `
        export function requirePermissionScope(permission, facility) {
          fixture.calls.push(permission + (facility ? "@" + facility : ""));
          if (fixture.denied === permission) throw Error("FORBIDDEN");
          return { organisationId: "org", userId: "staff", facilityIds: ["mid"] };
        }
        export const facilityWhere = scope => ({ organisationId: scope.organisationId, id: { in: scope.facilityIds } });
      ` : result.path.endsWith("/db") ? `
        export const db = { lead: { findFirst({ where }) {
          assert.deepEqual(where, { id: "lead", facility: { organisationId: "org", id: { in: ["mid"] }, publicSlug: "midpoint", active: true } });
          if (fixture.missing) return null;
          return { facilityId: "mid", productLine: "STORAGE", stage: fixture.closed ? "LOST" : "NEW",
            source: "WhatsApp", expectedMoveIn: null, desiredUnitType: null,
            customer: { email: "customer@example.com" }, reservations: [] };
        } } };
      ` : `
        export const sameOrigin = request => request.headers.get("origin") === "https://fixture.invalid";
        export const rateLimit = () => fixture.limited;
      ` }));
    } }],
  });
  const loaded = { exports: {} as { POST: (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response> } };
  const localEnv = { ...process.env, MIDPOINT_LEAD_DRAFTS_ENABLED: "true", MIDPOINT_LEAD_DRAFT_OPENAI_KEY: "fixture-key" };
  const fakeFetch = async (_url: string, init: RequestInit) => {
    fixture.inputs.push(JSON.parse(JSON.parse(String(init.body)).input));
    return Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "What are you storing?" }] }] });
  };
  new Function("require", "module", "exports", "fixture", "assert", "process", "fetch", output.outputFiles[0].text)(
    createRequire(import.meta.url), loaded, loaded.exports, fixture, assert, { env: localEnv }, fakeFetch,
  );
  const post = (body: unknown = { context: "" }, origin = "https://fixture.invalid") => loaded.exports.POST(
    new Request("https://fixture.invalid/api/v1/leads/lead/reply-draft", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: "lead" }) },
  );
  assert.equal((await post(undefined, "https://other.invalid")).status, 403);
  assert.deepEqual(fixture.calls, []);
  fixture.denied = "leads.view";
  assert.equal((await post()).status, 403);
  fixture.denied = "";
  fixture.missing = true;
  assert.equal((await post()).status, 404);
  fixture.missing = false;
  fixture.denied = "leads.manage";
  assert.equal((await post()).status, 403);
  assert.equal(fixture.calls.at(-1), "leads.manage@mid");
  fixture.denied = "";
  fixture.closed = true;
  assert.equal((await post()).status, 409);
  fixture.closed = false;
  assert.equal((await post({ context: "", notes: "Whole CRM note" })).status, 422);
  fixture.limited = true;
  assert.equal((await post()).status, 429);
  fixture.limited = false;
  localEnv.MIDPOINT_LEAD_DRAFTS_ENABLED = "false";
  assert.equal((await post()).status, 503);
  assert.deepEqual(fixture.inputs, []);
  localEnv.MIDPOINT_LEAD_DRAFTS_ENABLED = "true";
  const response = await post({ context: "Sofa" });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Cache-Control") ?? "", /no-store/);
  assert.deepEqual(await response.json(), { data: { reply: "What are you storing?" } });
  assert.deepEqual(fixture.inputs, [{ context: "Sofa", product: "self-storage", expectedMoveIn: null, unitType: null, stage: "NEW" }]);
});
