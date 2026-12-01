import { build } from "esbuild";
import { chromium, expect } from "@playwright/test";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

const bundle = await build({
  entryPoints: ["tests/browser/additional-access-fixture.jsx"], bundle: true, write: false, outdir: "out", format: "esm", jsx: "automatic",
  plugins: [{ name: "navigation-fixture", setup(builder) {
    builder.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "navigation", namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: "export const useRouter = () => ({refresh: () => {}});", loader: "js" }));
  } }],
});
const server = createServer((req, res) => {
  if (req.url === "/fixture.js") { res.setHeader("Content-Type", "text/javascript"); return res.end(bundle.outputFiles.find(file => file.path.endsWith(".js")).text); }
  if (req.url === "/fixture.css") { res.setHeader("Content-Type", "text/css"); return res.end(bundle.outputFiles.find(file => file.path.endsWith(".css")).text); }
  res.setHeader("Content-Type", "text/html");
  res.end('<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>');
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
const base = `http://127.0.0.1:${server.address().port}`, writes = [], errors = [], invitations = [];
try {
  const page = await browser.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/v1/access/additional-people**", route => {
    if (route.request().method() === "GET") return route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jMioAAAAASUVORK5CYII=", "base64") });
    writes.push(route.request().method());
    return route.fulfill({ json: { data: { ok: true } } });
  });
  await page.route("**/api/tenant/additional-access-people**", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { data: [], emailInvitesAvailable: new URL(page.url()).searchParams.has("invites") } });
    writes.push(route.request().method());
    const body = route.request().postDataJSON();
    if (body.email) {
      invitations.push(body);
      return route.fulfill({ json: { data: { sent: true } } });
    }
    return route.fulfill({ json: { data: { id: "test-person", name: "Second Person", status: "NOMINATED" } } });
  });
  await page.goto(base);
  await expect(page.getByText("Additional-person photo collection is unavailable", { exact: false })).toBeVisible();
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await page.goto(base + "?policy&readonly");
  await expect(page.getByRole("button", { name: "View privately" })).toHaveCount(0);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await page.goto(base + "?policy");
  assert.equal(await page.locator(".face-additional-form").first().evaluate(element => getComputedStyle(element).display), "grid");
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await mkdir("output/facial-access", { recursive: true });
  await page.screenshot({ path: "output/facial-access/additional-390.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole("button", { name: "Approve photo" })).toBeDisabled();
  await page.getByRole("button", { name: "View privately" }).click();
  await expect(page.getByRole("img", { name: "Private access photo" })).toBeVisible();
  await page.getByRole("button", { name: "Approve photo" }).click();
  await expect(page.getByText("Photo reviewed. Hikvision access is not active.")).toBeVisible();
  assert.deepEqual(writes, ["PATCH"]);
  const capture = page.locator("form").filter({ has: page.locator('input[name="image"]') });
  await capture.locator('input[name="image"]').setInputFiles({ name: "synthetic.png", mimeType: "image/png", buffer: Buffer.from("fixture") });
  await capture.getByRole("button", { name: "Capture photo" }).click();
  assert.equal(await capture.locator('input[name="consent"]').evaluate(element => element.validity.valueMissing), true);
  assert.deepEqual(writes, ["PATCH"]);
  await capture.locator('input[name="consent"]').check();
  await capture.getByRole("button", { name: "Capture photo" }).click();
  assert.equal(await capture.locator('input[name="identityConfirmed"]').evaluate(element => element.validity.valueMissing), true);
  assert.deepEqual(writes, ["PATCH"]);
  await capture.locator('input[name="identityConfirmed"]').check();
  await capture.getByRole("button", { name: "Capture photo" }).click();
  await expect(page.getByText("Photo saved for review. Access is not active.")).toBeVisible();
  assert.deepEqual(writes, ["PATCH", "POST"]);
  await page.goto(base + "?tenant");
  await page.getByLabel("Full name").fill("Second Person");
  await page.getByRole("button", { name: "Add person" }).click();
  await expect(page.getByText("Second Person", { exact: false })).toBeVisible();
  assert.deepEqual(writes, ["PATCH", "POST", "POST"]);
  await expect(page.getByRole("button", { name: "Send photo invitation" })).toHaveCount(0);
  await page.goto(base + "?tenant&invites");
  await page.getByLabel("Full name").fill("Second Person");
  await page.getByRole("button", { name: "Add person" }).click();
  await page.getByLabel("Email for Second Person").fill("manager@example.invalid");
  await page.getByRole("button", { name: "Send photo invitation" }).click();
  await expect(page.getByRole("status")).toHaveText("Photo invitation sent to Second Person. The link expires in 24 hours.");
  assert.deepEqual(invitations, [{ reservationId: "synthetic-booking", personId: "test-person", email: "manager@example.invalid" }]);
  assert.deepEqual(writes, ["PATCH", "POST", "POST", "POST", "POST"]);
  assert.deepEqual(errors, []);
  console.log("Additional access browser fixture: default-off, scoped controls, review, nomination and email invitation passed.");
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
