import { build } from "esbuild";
import { chromium, expect } from "@playwright/test";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

const bundle = await build({
  entryPoints: ["tests/browser/additional-access-fixture.jsx"], bundle: true, write: false, outdir: "out", format: "esm", jsx: "automatic",
  plugins: [{ name: "navigation-fixture", setup(builder) {
    builder.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "navigation", namespace: "fixture" }));
    builder.onResolve({ filter: /^next\/image$/ }, () => ({ path: "image", namespace: "fixture" }));
    builder.onLoad({ filter: /^image$/, namespace: "fixture" }, () => ({ contents: "export default function Image({unoptimized, ...props}) { return <img {...props} />; }", loader: "jsx", resolveDir: process.cwd() }));
    builder.onLoad({ filter: /^navigation$/, namespace: "fixture" }, () => ({ contents: "export const useRouter = () => ({refresh: () => {}});", loader: "js" }));
  } }],
});
const server = createServer((req, res) => {
  if (req.url === "/fixture.js") { res.setHeader("Content-Type", "text/javascript"); return res.end(bundle.outputFiles.find(file => file.path.endsWith(".js")).text); }
  if (req.url === "/fixture.css") { res.setHeader("Content-Type", "text/css"); return res.end(bundle.outputFiles.find(file => file.path.endsWith(".css")).text); }
  res.setHeader("Content-Type", "text/html");
  res.end('<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>');
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const base = `http://127.0.0.1:${server.address().port}`, writes = [], errors = [];
try {
  const page = await browser.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/v1/access/additional-people**", route => {
    if (route.request().method() === "GET") return route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jMioAAAAASUVORK5CYII=", "base64") });
    writes.push(route.request().method());
    return route.fulfill({ json: { data: { ok: true } } });
  });
  await page.route("**/api/tenant/additional-access-people**", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { data: [] } });
    writes.push(route.request().method());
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
  const emailToken = "a".repeat(43);
  let photoUploads = 0;
  let fileChoosers = 0;
  page.on("filechooser", () => fileChoosers++);
  await page.route("**/api/access/capture", route => {
    const request = route.request();
    if (request.postData() === emailToken) {
      return route.fulfill({ json: { data: { name: "Example Recipient", notice: "Synthetic privacy notice", consentLabel: "Synthetic photo consent", retentionHours: 72, policyHash: "fixture-policy" } } });
    }
    const body = request.postData();
    for (const part of ['name="consent"', 'name="policyHash"', 'name="image"; filename="stor24-access-photo.jpg"', 'name="captureSource"']) assert.ok(body.includes(part), part);
    assert.ok(body.includes("fixture-policy"));
    photoUploads++;
    return route.fulfill({ status: 201, json: { data: { captured: true } } });
  });

  await page.goto(base + "?email#" + emailToken);
  const camera = page.getByRole("button", { name: "Take photo with camera" });
  const video = page.getByLabel("Front camera preview");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(camera).toBeInViewport();
  await expect(page.getByText("Synthetic privacy notice")).toBeVisible();

  await camera.click();
  await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThan(1);
  await video.evaluate(element => { window.fixtureCameraTrack = element.srcObject.getVideoTracks()[0]; });
  await page.getByRole("button", { name: "Cancel camera" }).click();
  await expect.poll(() => page.evaluate(() => window.fixtureCameraTrack.readyState)).toBe("ended");

  await camera.click();
  await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThan(1);
  await video.evaluate(element => { window.fixtureCameraTrack = element.srcObject.getVideoTracks()[0]; });
  await page.getByRole("button", { name: "Capture photo", exact: true }).click();
  const photo = page.getByAltText("Selected access photograph");
  await expect.poll(() => photo.evaluate(element => element.naturalWidth)).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => window.fixtureCameraTrack.readyState)).toBe("ended");
  assert.equal(fileChoosers, 0);
  const submit = page.getByRole("button", { name: "Submit my photograph" });
  await submit.click();
  assert.equal(photoUploads, 0);
  await page.getByLabel("Synthetic photo consent").check();
  await submit.click();
  await expect(page.getByRole("status")).toContainText("Your photo was saved for staff review.");
  assert.equal(photoUploads, 1);

  await page.reload();
  await page.goto(base + "?email#" + emailToken);
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("Permission denied", "NotAllowedError"); };
  });
  await camera.click();
  await expect(page.getByRole("alert")).toContainText("Check your browser’s camera permission");
  await expect(page.getByLabel("Choose your access photograph")).toBeVisible();
  assert.equal(fileChoosers, 0);
  assert.deepEqual(errors, []);
  await page.getByLabel("Choose your access photograph").setInputFiles({ name: "synthetic.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jMioAAAAASUVORK5CYII=", "base64") });
  await expect.poll(() => photo.evaluate(element => element.naturalWidth)).toBe(1);
  await expect(page.getByRole("alert")).toHaveCount(0);
  console.log("Additional access browser: scoped controls, review, nomination, emailed camera, consent and file fallback passed.");
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
