import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const source = ts.transpileModule(
  readFileSync("src/app/api/v1/customers/[customerId]/documents/route.ts", "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;
const hash = content => createHash("sha256").update(content).digest("hex");

function fixture(permissions) {
  const state = { audits: [], protections: [], document: null };
  const populated = {
    id: "paper", type: "LEASE_AGREEMENT", externalId: null, status: "SIGNED", createdAt: new Date("2026-12-08"),
    signedAt: new Date("2026-12-08"), pdf: { documentId: "paper" },
    tenancy: { facility: { name: "Midpoint" }, account: { accountNumber: "SYN-ACCOUNT" } },
  };
  const module = { exports: {} };
  const imports = {
    "node:crypto": { createHash },
    "@/lib/auth-guards": { authErrorResponse: error => new Response(null, { status: error.message === "FORBIDDEN" ? 403 : 500 }) },
    "@/lib/db": { db: {
      document: {
        findFirst: async query => { state.download = query; return state.document; },
        findMany: async query => { state.list = query; return [populated]; },
      },
      auditEvent: { create: async event => state.audits.push(event.data) },
    } },
    "@/lib/dlp-transfer-service": { protectDlpResponse: async (response, scope) => {
      state.protections.push(scope);
      return state.blocked ? new Response(null, { status: 403 }) : response;
    } },
    "@/lib/scope": {
      requirePermissionScope: async permission => {
        if (!(permission in permissions)) throw new Error("FORBIDDEN");
        return { organisationId: "org-a", userId: "staff", facilityIds: permissions[permission] };
      },
      facilityWhere: scope => ({ organisationId: scope.organisationId, id: { in: scope.facilityIds } }),
    },
  };
  runInNewContext(source, { exports: module.exports, require: name => imports[name], Error, Request, Response, URL, Buffer });
  return { state, get: (query = "") => module.exports.GET(new Request(`https://example.invalid/customer${query}`), {
    params: Promise.resolve({ customerId: "customer-a" }),
  }) };
}

test("customer documents require staff operations access and enforce separate facility scopes", async () => {
  const denied = fixture({ "billing.view": ["store-a"] });
  assert.equal((await denied.get()).status, 403);
  assert.equal(denied.state.list, undefined);

  const operationsOnly = fixture({ "operations.view": ["store-a"] });
  assert.equal((await operationsOnly.get()).status, 200);
  assert.equal(operationsOnly.state.list.where.OR.length, 1);
  assert.equal((await operationsOnly.get("?download=inv")).status, 404);
  assert.equal(operationsOnly.state.download, undefined);

  const { state, get } = fixture({ "operations.view": ["store-a", "store-b"], "billing.view": ["store-b"] });
  const res = await get();
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control"), /no-store/);
  const { data } = await res.json();
  assert.equal(data[0].id, "paper");
  assert.equal(data[0].format, "PDF");
  const { tenancy, OR: [agreements, financial] } = state.list.where;
  assert.equal(tenancy.customerId, "customer-a");
  assert.equal(tenancy.account.customerId, "customer-a");
  assert.equal(tenancy.customer.organisationId, "org-a");
  assert.deepEqual(tenancy.facility.id.in, ["store-a", "store-b"]);
  assert.equal(agreements.status, "SIGNED");
  const allowed = financial.AND[0].OR;
  assert.equal(allowed.length, 1);
  assert.equal(allowed[0].type, "INVOICE");
  assert.deepEqual(allowed[0].tenancy.facility.id.in, ["store-b"]);
  assert.equal(state.list.select.content, undefined);
  assert.equal(state.list.select.pdf.select.bytes, undefined);
});

test("financial download returns the original bytes after verification and protection", async () => {
  const bytes = Buffer.from("%PDF-1.7\nSynthetic invoice fixture");
  const { state, get } = fixture({ "operations.view": ["store-a"], "billing.view": ["store-a"], "ledger.view": ["store-a"] });
  assert.equal((await get("?download=other")).status, 404);
  assert.equal(state.download.where.id, "other");
  assert.equal(state.download.where.tenancy.customerId, "customer-a");
  assert.equal(state.download.where.AND[0].OR.length, 2);

  state.document = {
    id: "inv", type: "INVOICE", externalId: "INV-SYN", content: "<html>Archive</html>", sha256: null,
    pdf: { bytes, sha256: "invalid" }, tenancy: { facilityId: "store-a" },
  };
  assert.equal((await get("?download=inv")).status, 409);
  assert.equal(state.audits.length, 0);
  assert.equal(state.protections.length, 0);
  state.document.pdf.sha256 = hash(bytes);
  state.blocked = true;
  assert.equal((await get("?download=inv")).status, 403);
  assert.equal(state.audits.length, 0);
  state.blocked = false;
  const invoice = await get("?download=inv");
  assert.equal(invoice.headers.get("content-type"), "application/pdf");
  assert.equal(invoice.headers.get("content-disposition"), 'attachment; filename="INV-SYN.pdf"');
  assert.deepEqual(Buffer.from(await invoice.arrayBuffer()), bytes);
  assert.equal(state.audits[0].entityId, "inv");

  const html = "<html>Synthetic statement</html>";
  state.document = { ...state.document, id: "stm", type: "STATEMENT", content: html, sha256: hash(html), pdf: null };
  const statement = await get("?download=stm");
  assert.match(statement.headers.get("content-security-policy"), /sandbox/);
  assert.match(statement.headers.get("content-type"), /^text\/html/);
  assert.equal(await statement.text(), html);
});
