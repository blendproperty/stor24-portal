import { fixtureBrandAssets } from "./fixture-brand-assets.mjs";
import { build } from "esbuild";
import { chromium, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const bundle = await build({ entryPoints: ["tests/browser/monthly-billing-fixture.jsx"], bundle: true, write: false, format: "esm", jsx: "automatic" });
const css = (await readFile("src/app/globals.css", "utf8")).replace('@import "tailwindcss";', "");
const brandAssets = await fixtureBrandAssets();
const server = createServer(async (req, res) => {
  if (req.url === "/fixture.js") { res.setHeader("Content-Type", "text/javascript"); return res.end(bundle.outputFiles[0].text); }
  if (req.url === "/fixture.css") { res.setHeader("Content-Type", "text/css"); return res.end(css); }
  if (req.url?.startsWith("/brand/")) { const asset = brandAssets.get(req.url); if (asset) return res.end(asset); res.writeHead(404); return res.end(); }
  res.setHeader("Content-Type", "text/html"); res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>');
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
const calls = [], errors = [];
let saved = { firstPeriod: "2026-02", proration: "ACTUAL_DAYS", taxPercent: 15, rentTaxable: true, insuranceEnabled: false, insuranceTaxable: false, charges: [], discount: null, approvalReference: "Fixture approval only" };
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/api/v1/billing/monthly**", async route => {
    const req = route.request();
    if (req.method() === "GET" && req.url().includes("draft=true")) return route.fulfill({json:{data:{period:"2026-12",fingerprint:"c".repeat(64),customerName:"Example Tenant",total:1150,taxTotal:150,lines:[{key:"rent",description:"Draft rent",amount:1150,taxAmount:150,type:"CHARGE"}]}}});
    if (req.method() === "GET") return route.fulfill({ json: { data: req.url().includes("accountId=") ? { plan: saved, invoices: [] } : [{ id: "cmfixtureaccount000000000001", accountNumber: "CI-101", customer: { email: "fixture@example.invalid", firstName: "Example", lastName: "Tenant", companyName: null }, tenancy: { facilityId: "cmfixturefacility000000001", status: "ACTIVE", facility: { name: "Training store with a deliberately long facility name" } } }, { id: "cmfixtureaccount000000000002", accountNumber: "CI-102", customer: { email: "second@example.invalid", firstName: "Second", lastName: "Tenant", companyName: null }, tenancy: { facilityId: "cmfixturefacility000000001", status: "ACTIVE", facility: { name: "Training store" } } }] } });
    const body = req.postDataJSON(); calls.push(body);
    if (body.action === "plan") { saved = body.plan; return route.fulfill({ json: { data: saved } }); }
    if (body.action === "preview-multi") return route.fulfill({json:{data:{periods:["2026-11","2026-12"],fingerprint:"d".repeat(64),total:2300,bills:[{total:1150,lines:[{key:"r1",description:"Rent one",amount:1150,taxAmount:150,type:"CHARGE"}]},{total:1150,lines:[{key:"r2",description:"Rent two",amount:1150,taxAmount:150,type:"CHARGE"}]}]}}});
    if (body.action === "preview-next") return route.fulfill({ json: { data: { period: "2026-12", fingerprint: "b".repeat(64), customerName: "Example Tenant", total: 1150, taxTotal: 150, lines: [{ key: "rent", description: "Next month rent", amount: 1150, taxAmount: 150, type: "CHARGE" }] } } });
    if (body.action === "preview") return route.fulfill({ json: { data: { fingerprint: "a".repeat(64), customerName: "Example Tenant", total: 1150, taxTotal: 150, lines: [{ key: "rent", description: "Rent — unit 101", amount: 1150, taxAmount: 150, type: "CHARGE" }] } } });
    return route.fulfill({ json: { data: { documentId: "fixture-document", invoiceNumber: "INV-202602-CI-101" } } });
  });
  await page.route("**/api/v1/billing/invoice-schedule**", async route => { if (route.request().method() === "GET") return route.fulfill({json:{data:{date:"2026-11-17"}}}); const body=route.request().postDataJSON(); calls.push({schedule:body}); return route.fulfill({json:{data:{date:body.date}}}); });
  await page.route("**/api/v1/billing/monthly/invoice/*/send", async route => { calls.push({send:route.request().postDataJSON()}); return route.fulfill({json:{data:{accepted:true}}}); });
  page.on("dialog", dialog => dialog.accept());
  await page.route("**/api/v1/billing/monthly/batch", async route => { const body=route.request().postDataJSON(); calls.push({batch:body}); return route.fulfill({json:{data:body.action === "review" ? body.accountIds.map(accountId=>({accountId,draft:{period:"2026-12",fingerprint:"f".repeat(64),accountNumber:"CI-101",customerName:"Example Tenant",total:1150,taxTotal:150,lines:[{key:"rent",description:"Batch rent",amount:1150,taxAmount:150,type:"CHARGE"}]},error:null})) : body.items.map(item=>({accountId:item.accountId,posted:{invoiceNumber:"INV-BATCH"},error:null}))}}); });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.getByRole("checkbox", { name: /CI-101/ }).check();
  await page.getByRole("checkbox", { name: /CI-102/ }).check();
  await page.getByRole("button", { name: "Review selected accounts" }).click();
  await expect(page.getByRole("button", { name: "Approve reviewed accounts" })).toBeDisabled();
  await page.getByLabel("I reviewed the listed charges and notice status.").check();
  await page.getByRole("button", { name: "Approve reviewed accounts" }).click();
  await expect(page.getByRole("heading", { name: "Batch results" })).toBeVisible();
  assert.equal(calls.filter(c => c.batch?.action === "approve").length,1);
  assert.equal(calls.find(c => c.batch?.action === "approve").batch.items.length,2);
  await page.getByLabel("Customer account").selectOption("cmfixtureaccount000000000001");
  await page.getByLabel("Billing month", { exact: true }).fill("2026-02");
  await expect(page.getByLabel("Generation date")).toHaveValue("2026-11-17");
  await page.getByLabel("Generation date").fill("2026-11-12");
  await page.getByRole("button", { name: "Save generation date" }).click();
  assert.equal(calls.find(c => c.schedule)?.schedule.date, "2026-11-12");
  await page.getByRole("button", { name: "Load prepared draft" }).click();
  await expect(page.getByRole("button", { name: "Approve and post invoice" })).toBeDisabled();
  assert.equal(calls.filter(c => c.action === "approve-draft").length,0);
  await page.getByLabel("I reviewed the charges and customer notice status.").check();
  await page.getByRole("button", { name: "Approve and post invoice" }).click();
  assert.equal(calls.filter(c => c.action === "approve-draft").length,1);
  await expect(page.getByRole("link", { name: "Download PDF" })).toHaveAttribute("href", /format=pdf$/);
  await page.getByRole("button", { name: "Email invoice PDF" }).click();
  assert.equal(calls.filter(c => c.send).length,1);
  assert.equal(calls.find(c => c.send).send.email,"fixture@example.invalid");
  await page.getByRole("button", { name: "Review multiple months" }).click();
  await expect(page.getByRole("button", { name: "Post multiple months" })).toBeDisabled();
  await page.getByLabel("I reviewed every month and approve posting these charges.").check();
  await page.getByRole("button", { name: "Post multiple months" }).click();
  assert.equal(calls.filter(c => c.action === "post-multi").length,1);
  await page.getByRole("button", { name: "Review next month" }).click();
  await expect(page.getByText("Estimate for 2026-12 · Example Tenant")).toBeVisible();
  assert.equal(calls.filter(c => c.action === "post").length, 0);
  await page.getByRole("button", { name: "Preview monthly invoice" }).click();
  await expect(page.getByRole("button", { name: "Post charges and save invoice" })).toBeDisabled();
  assert.equal(calls.filter(c => c.action === "post").length, 0);
  await page.getByLabel("I have checked").check();
  await expect(page.getByRole("button", { name: "Post charges and save invoice" })).toBeEnabled();
  await page.getByLabel("Billing month", { exact: true }).fill("2026-03");
  await expect(page.locator(".monthly-preview")).toHaveCount(0);
  await page.getByRole("button", { name: "Add recurring charge" }).click();
  await expect(page.getByRole("button", { name: "Preview monthly invoice" })).toBeDisabled();
  await page.getByLabel("Charge code", { exact: true }).fill("ADMIN");
  await page.getByLabel("Description", { exact: true }).fill("Approved monthly admin");
  await page.getByLabel("Monthly amount (R)").fill("115");
  await page.getByRole("button", { name: "Save approved terms" }).click();
  await page.getByRole("button", { name: "Preview monthly invoice" }).click();
  await mkdir("output/monthly-billing", { recursive: true });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `Overflow at ${width}`);
    await page.screenshot({ path: `output/monthly-billing/${width}.png`, fullPage: true });
  }
  await page.getByLabel("I have checked").check();
  await page.getByRole("button", { name: "Post charges and save invoice" }).click();
  await expect(page.getByText("Posted INV-202602-CI-101.")).toBeVisible();
  assert.equal(calls.filter(c => c.action === "post").length, 1);
  assert.equal(calls.find(c => c.action === "post").confirm, true);
  const sendCount = calls.filter(c => c.send).length;
  await page.goto(`http://127.0.0.1:${server.address().port}/?accountId=cmfixtureaccount000000000002#saved-invoices`);
  await expect(page.getByLabel("Customer account")).toHaveValue("cmfixtureaccount000000000002");
  await expect(page.getByRole("heading", { name: "Saved monthly invoices" })).toBeVisible();
  await expect(page.getByText("No saved monthly invoices for this account.")).toBeVisible();
  assert.equal(calls.filter(c => c.send).length, sendCount);
  await page.goto(`http://127.0.0.1:${server.address().port}/?accountId=unknown#saved-invoices`);
  await expect(page.getByLabel("Customer account")).toHaveValue("");
  await expect(page.getByRole("heading", { name: "Saved monthly invoices" })).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log("Monthly billing browser checks passed: review gate, edit invalidation, plan save, posting contract and desktop/mobile bounds. All data and financial writes were isolated fixtures.");
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
