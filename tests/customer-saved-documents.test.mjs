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
  const state = { audits: [], protections: [], document: null, accounts: [], photoCustomer: null };
  const populated = {
    id: "paper", type: "LEASE_AGREEMENT", externalId: null, status: "SIGNED", createdAt: new Date("2026-12-08"),
    signedAt: new Date("2026-12-08"), pdf: { documentId: "paper" },
    tenancy: { facility: { name: "Midpoint" }, account: { accountNumber: "SYN-ACCOUNT" } },
  };
  const routeExports = {};
  const imports = {
    "node:crypto": { createHash },
    "@/lib/auth-guards": { authErrorResponse: error => new Response(null, { status: error.message === "FORBIDDEN" ? 403 : 500 }) },
    "@/lib/db": { db: {
      document: {
        findFirst: async query => { state.download = query; return state.document; },
        findMany: async query => { state.list = query; return [populated]; },
      },
      auditEvent: { create: async event => state.audits.push(event.data) },
      tenancy: {
        findMany: async query => { state.invoiceOptions = query; return state.accounts; },
        findFirst: async query => { state.welcomeOptions = query; return state.welcomeTenancy ?? null; },
      },
      customer: { findFirst: async query => { state.photoOptions = query; return state.photoCustomer; } },
    } },
    "@/lib/dlp-transfer-service": { protectDlpResponse: async (response, scope) => {
      state.protections.push(scope);
      return state.blocked ? new Response(null, { status: 403 }) : response;
    } },
    "@/lib/hikcentral-face-capture": { remoteHikCentralPhotoPolicy: (_organisationId, facilityId) => facilityId === "store-a" },
    "@/lib/facial-photo-control": { photoControlSnapshot: async () => ({ enabled: true }) },
    "@/lib/tenant-welcome-source": { invitedTenancy: { status: { in: ["ACTIVE", "NOTICE_GIVEN"] }, OR: [
      { customer: { emailVerifiedAt: { not: null } } },
      { documents: { some: { type: "LEASE_AGREEMENT", provider: "PAPER", status: "SIGNED" } } },
    ] } },
    "@/lib/tenant-invitation-whatsapp": { tenantInvitationWhatsAppBlock: (_phone, consent) => consent?.whatsapp ? null : "Consent required" },
    "@/lib/scope": {
      requirePermissionScope: async permission => {
        if (!(permission in permissions)) throw new Error("FORBIDDEN");
        return { organisationId: "org-a", userId: "staff", facilityIds: permissions[permission] };
      },
      facilityWhere: scope => ({ organisationId: scope.organisationId, id: { in: scope.facilityIds } }),
    },
  };
  runInNewContext(source, { exports: routeExports, require: name => imports[name], Error, Request, Response, URL, Buffer });
  return { state, get: (query = "") => routeExports.GET(new Request(`https://example.invalid/customer${query}`), {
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
  assert.equal(operationsOnly.state.welcomeOptions, undefined);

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

test("tenant send options scope invoices and photos and exclude a reversed move-in charge", async () => {
  const { state, get } = fixture({
    "operations.view": ["store-a"], "billing.view": ["store-a"], "billing.documents.send": ["store-a"], "access.manage": ["store-a"], "operations.manage": ["store-a"],
  });
  const money = value => ({ gt: n => value > n, toFixed: digits => value.toFixed(digits) });
  state.accounts = [{ facility: { name: "Midpoint" }, account: { id: "a", accountNumber: "SYN-ACCOUNT", balance: money(0), ledgerEntries: [
    { id: "paid-charge", type: "CHARGE", amount: money(4500), taxAmount: money(586.96) },
    { id: "old-charge", type: "CHARGE", amount: money(100), taxAmount: money(0) },
    { id: "correction", type: "CREDIT", reversalOfId: "old-charge" },
  ] } }];
  state.photoCustomer = { tenancies: [{ facility: { id: "store-a", name: "Midpoint" } }, { facility: { id: "store-b", name: "Other" } }] };
  assert.equal((await (await get()).json()).welcomeAccountId, null);
  state.welcomeTenancy = { account: { id: "a" }, facilityId: "store-a", customer: { phone: "+27000000000", communicationConsent: { whatsapp: true } } };
  const { moveInInvoices, photoStores, welcomeAccountId, welcomeWhatsApp } = await (await get()).json();
  assert.equal(welcomeAccountId, "a");
  assert.deepEqual(welcomeWhatsApp, { phone: "+27000000000", blockedReason: null });
  assert.equal(state.welcomeOptions.where.customerId, "customer-a");
  assert.equal(state.welcomeOptions.where.account.customerId, "customer-a");
  assert.equal(state.welcomeOptions.where.OR[0].customer.emailVerifiedAt.not, null);
  assert.equal(state.welcomeOptions.where.OR[1].documents.some.provider, "PAPER");
  assert.deepEqual(state.welcomeOptions.where.AND[0].facility.id.in, ["store-a"]);
  assert.deepEqual(moveInInvoices[0].lines, [{ id: "paid-charge", amount: "4500.00", tax: "586.96" }]);
  assert.deepEqual(photoStores, [{ id: "store-a", name: "Midpoint", version: 0 }]);
  assert.equal(state.invoiceOptions.where.customerId, "customer-a");
  assert.equal(state.invoiceOptions.where.documents.none.type, "INVOICE");
  assert.deepEqual(state.photoOptions.where.select, undefined);
  assert.deepEqual(state.photoOptions.select.tenancies.where.AND[0].facility.id.in, ["store-a"]);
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

test("My STOR24 returns the issued invoice PDF and keeps unissued or unrelated documents private", async () => {
  const pdf = Buffer.from("%PDF-1.7\nMy STOR24 synthetic invoice");
  const html = "<html>My STOR24 synthetic statement</html>";
  const customer = { organisationId: "org", id: { in: ["owner"] }, emailVerifiedAt: { not: null } };
  let signedIn = true;
  const docs = {
    invoice: { type: "INVOICE", status: "SENT", externalId: "INV-SYN", pdf: { bytes: pdf, sha256: hash(pdf) }, content: html, sha256: hash(html) },
    statement: { type: "STATEMENT", status: "SENT", content: html, sha256: hash(html) },
  };
  const imports = {
    "node:crypto": { createHash },
    "@/lib/tenant-portal-auth": {
      requireTenantSession: async () => {
        if (!signedIn) throw new Error("TENANT_UNAUTHENTICATED");
        return { organisationId: "org", customerIds: ["owner"] };
      },
      tenantRateLimit: async () => false,
    },
    "@/lib/tenant-portal-security": { tenantCustomerScope: () => customer },
    "@/lib/tenant-portal-response": {
      tenantPrivateHeaders: { "Cache-Control": "private, no-store" },
      tenantPdf: (body, filename) => new Response(body, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${filename}"` } }),
      tenantError: error => new Response(null, { status: { TENANT_NOT_FOUND: 404, TENANT_UNAUTHENTICATED: 401, DOCUMENT_UNAVAILABLE: 503 }[error.message] }),
    },
    "@/lib/db": { db: {
      document: { findFirst: async ({ where }) => {
        assert.equal(where.tenancy.customer, customer);
        assert.equal(where.tenancy.account.customer, customer);
        return docs[where.id];
      } },
      auditEvent: { create: async () => {} },
    } },
    "@/lib/dlp-transfer-service": { protectDlpResponse: async response => response },
  };
  const routeExports = {};
  const tenantRoute = ts.transpileModule(readFileSync("src/app/api/tenant/documents/[kind]/[id]/route.ts", "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  runInNewContext(tenantRoute, { exports: routeExports, require: name => imports[name] ?? {}, Error, Response });
  const get = id => routeExports.GET(new Request("https://example.invalid/documents"), { params: Promise.resolve({ kind: "issued", id }) });

  const invoice = await get("invoice");
  assert.equal(invoice.headers.get("content-disposition"), 'attachment; filename="INV-SYN.pdf"');
  assert.deepEqual(Buffer.from(await invoice.arrayBuffer()), pdf);
  const statement = await get("statement");
  assert.match(statement.headers.get("content-security-policy"), /sandbox/);
  assert.equal(await statement.text(), html);
  assert.equal((await get("other-customer")).status, 404);
  docs.invoice.pdf.sha256 = "invalid";
  assert.equal((await get("invoice")).status, 503);
  docs.invoice.status = "GENERATED";
  assert.equal((await get("invoice")).status, 404);
  signedIn = false;
  assert.equal((await get("statement")).status, 401);
});
