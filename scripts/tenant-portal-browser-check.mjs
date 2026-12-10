// UI-only synthetic fixtures. No email, customer or financial mutation is performed.
// Supply TEST_RUNTIME_PACKAGE pointing to a package.json with @playwright/test installed.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const require = createRequire(process.env.TEST_RUNTIME_PACKAGE || import.meta.url);
const { chromium } = require("@playwright/test");
const base = process.env.TENANT_TEST_ORIGIN || "http://localhost:3041";
if (new URL(base).hostname !== "localhost") throw new Error("This fixture test is local-only.");
const browser = await chromium.launch({ headless: true });
await mkdir("output/tenant-ui", { recursive: true });
try {
  for (const width of [1440, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    let signedIn = false;
    const accounts = Array.from({ length: 25 }, (_, index) => ({ id: `sample-${index}`, accountNumber: `ST24-SAMPLE-LONG-REFERENCE-${index}`, balance: "-10.00", currency: "ZAR", tenancy: index === 24 ? { status: "ACTIVE", facility: { name: "Midpoint" }, occupancies: [{ unit: { number: "106" } }] } : null }));
    const data = { debitOrders: [{id:'staff-document',kind:'staff',unitId:null,accountId:'sample-24',mandate:{id:'signed-bank',reference:'CI-ONLY',status:'SIGNED',signedPdfSha256:'synthetic-hash'}},{id:'other-document',kind:'staff',unitId:null,accountId:'sample-0',mandate:null}], accounts, units: [{ key: "account:sample-24", accountId: "sample-24", unitId: "unit-106", number: "106", facilityName: "Midpoint", status: "ACTIVE", reservations: [] }], merchandiseRequests: [], documents: [], agreements: [], payments: [{ id: "sample-payment", accountId: "sample-24", amount: "10.00", currency: "ZAR", processedAt: "2026-09-10T10:00:00Z", account: { accountNumber: "SAMPLE-ONLY" } }], expiresAt: new Date(Date.now() + 1800000).toISOString() };
    data.documents = [
      { id: "paper-lease", type: "LEASE_AGREEMENT", reference: null, format: "PDF", tenancy: { accountId: "sample-24" }, createdAt: "2026-09-10T10:00:00Z" },
      { id: "issued-invoice", type: "INVOICE", reference: "INV-SYN", format: "PDF", tenancy: { accountId: "sample-24" }, createdAt: "2026-09-10T10:00:00Z" },
      { id: "other-statement", type: "STATEMENT", reference: "STM-SYN", format: "HTML", tenancy: { accountId: "sample-0" }, createdAt: "2026-09-10T10:00:00Z" },
    ];
    let statementPath = "", mandateRequested = false;
    await page.route("**/api/tenant/**", async route => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/statement")) statementPath = url.pathname;
      if (url.pathname.endsWith("/auth/start")) return route.fulfill({ json: { message: "Synthetic code requested. No email sent." } });
      if (url.pathname.endsWith("/auth/verify")) { signedIn = true; return route.fulfill({ json: { ok: true } }); }
      if (url.pathname.endsWith("/auth/logout")) { signedIn = false; return route.fulfill({ json: { ok: true } }); }
      if (!signedIn) return route.fulfill({ status: 401, json: { error: "Sign in again." } });
      if (url.pathname.endsWith('/debit-order')) {assert.deepEqual(route.request().postDataJSON(),{id:'staff-document',kind:'staff'});mandateRequested=true;return route.fulfill({status:503,json:{error:'Synthetic mandate retry. No provider contacted.'}});}
      if (url.pathname.endsWith("/accounts")) return route.fulfill({ json: { data } });
      if (url.pathname.endsWith("/merchandise")) return route.fulfill({ json: { data: { products: [] } } });
      if (url.pathname.endsWith("/statement") && route.request().method() === "POST") return route.fulfill({ json: { message: "Synthetic secure link. No email sent." } });
      if (url.pathname.endsWith("/statement")) return route.fulfill({ json: { data: { accountNumber: "SAMPLE-ONLY", customerName: "Sample Tenant", currency: "ZAR", openingBalance: "0.00", closingBalance: "-10.00", rows: [{ id: "sample", date: "2026-09-10T10:00:00Z", description: "Sample payment", debit: "0.00", credit: "10.00", balance: "-10.00" }] } } });
      return route.fulfill({ status: 404, json: { error: "Fixture not found" } });
    });
    await page.goto(`${base}/my?organisation=stor24`);
    await page.getByLabel("Email on your STOR24 account").fill("sample@example.invalid");
    await page.getByRole("heading", { name: "Welcome back." }).waitFor();
    await page.locator(".tenant-entry-art").evaluate(image => image.decode());
    assert.ok(await page.locator(".tenant-entry-art").evaluate(image => image.naturalWidth > 0));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
    await page.screenshot({ path: `output/tenant-ui/login-${width}.png`, fullPage: true });
    await page.getByRole("button", { name: "Email me a sign-in code" }).click();
    await page.getByRole("heading", { name: "Check your inbox." }).waitFor();
    await page.screenshot({ path: `output/tenant-ui/code-${width}.png`, fullPage: true });
    await page.getByLabel("Your six-digit code").fill("123456");
    await page.getByRole("button", { name: "Open my account" }).click();
    await page.getByRole("heading", { name: "Your storage", exact: true }).waitFor();
    const bank = page.getByRole('region',{name:'Debit-order bank mandate'});
    await bank.getByText('Signed mandate confirmed and attached.').waitFor();
    assert.equal(await bank.getByRole('link',{name:'Download signed debit-order mandate PDF'}).getAttribute('href'),'/api/tenant/documents/mandate/signed-bank');
    assert.equal(await bank.count(),1);
    await bank.getByRole('button',{name:'Review bank mandate and confirmation'}).click();
    await page.getByRole('alert').filter({hasText:'Synthetic mandate retry'}).waitFor();assert.equal(mandateRequested,true);
    await page.screenshot({path:`output/tenant-ui/mandate-${width}.png`,fullPage:true});
    const selector = page.getByLabel("My units");
    const documents = page.locator("#tenant-documents");
    assert.match(await page.getByRole("region", { name: "Selected account" }).innerText(), /Signed agreement saved/);
    assert.equal(await documents.getByRole("link", { name: /Signed lease agreement.*PDF/ }).getAttribute("href"), "/api/tenant/documents/issued/paper-lease");
    assert.equal(await documents.getByRole("link", { name: /Invoice.*INV-SYN.*PDF/ }).getAttribute("href"), "/api/tenant/documents/issued/issued-invoice");
    assert.equal(await documents.getByText("STM-SYN", { exact: false }).count(), 0);
    assert.equal(await selector.inputValue(), "account:sample-24");
    assert.equal(await selector.locator("option").count(), 2);
    assert.equal(await page.locator(".tenant-account-summary").count(), 1);
    await page.getByRole("button", { name: "View statement" }).click();
    await page.getByRole("link", { name: "Download PDF", exact: true }).waitFor();
    assert.match(await page.locator(".tenant-table").innerText(), /Sample payment/);
    assert.equal(statementPath, "/api/tenant/accounts/sample-24/statement");
    await selector.selectOption("other");
    assert.equal(await page.locator(".tenant-account-summary select option").count(), 25);
    await page.locator(".tenant-account-summary select").selectOption("sample-0");
    assert.equal(await documents.getByRole("link", { name: /Statement.*STM-SYN.*HTML/ }).getAttribute("href"), "/api/tenant/documents/issued/other-statement");
    assert.equal(await documents.getByText("INV-SYN", { exact: false }).count(), 0);
    assert.equal(await page.locator(".tenant-table").count(), 0);
    await bank.getByRole('button',{name:'Set up and sign my bank mandate'}).waitFor();
    assert.equal(await bank.getByRole('link',{name:'Download signed debit-order mandate PDF'}).count(),0);
    await page.getByRole("button", { name: "View statement" }).click();
    await page.getByRole("link", { name: "Download PDF", exact: true }).waitFor();
    assert.equal(statementPath, "/api/tenant/accounts/sample-0/statement");
    const dimensions = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
    assert.ok(dimensions.scroll <= dimensions.width + 1, `Page overflow at ${width}`);
    await page.getByRole("button", { name: "Email secure link to me" }).click();
    await page.getByRole("status").filter({ hasText: "Synthetic secure link" }).waitFor();
    await page.screenshot({ path: `output/tenant-ui/account-${width}.png`, fullPage: true });
    await page.goto(`${base}/my?organisation=stor24&account=sample-12`);
    await page.locator(".tenant-account-summary select").waitFor();
    assert.equal(await page.locator(".tenant-account-summary select").inputValue(), "sample-12");
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("button", { name: "Email me a sign-in code" }).waitFor();
    assert.equal(await page.locator(".tenant-table").count(), 0);
    await page.close();
    console.log(`PASS ${width}px: sign-in, account, statement, secure-link action, logout, no overflow (mocked data).`);
  }
} finally { await browser.close(); }
