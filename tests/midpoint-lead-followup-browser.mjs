import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "@playwright/test";

const bundle = await build({
  stdin: {
    contents: `import { createRoot } from "react-dom/client";
      import { LeadsWorkspace } from "./src/components/leads-workspace";
      createRoot(document.getElementById("root")).render(<LeadsWorkspace />);`,
    resolveDir: process.cwd(), loader: "jsx",
  },
  tsconfig: "tsconfig.json", bundle: true, write: false, format: "iife", jsx: "automatic",
});
const css = await readFile("src/app/globals.css", "utf8");
const server = createServer((request, response) => {
  if (request.url === "/fixture.js") {
    response.writeHead(200, { "Content-Type": "text/javascript" }).end(bundle.outputFiles[0].text);
  } else if (request.url === "/fixture.css") {
    response.writeHead(200, { "Content-Type": "text/css" }).end(css);
  } else {
    response.writeHead(200, { "Content-Type": "text/html" }).end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><main id="root"></main><script src="/fixture.js"></script>');
  }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

const midpoint = { id: "midpoint", name: "Midpoint", canManage: true, midpointFollowup: true, midpointAiDrafts: true };
const other = { id: "other", name: "Other store", canManage: true };
const lead = (id, facility, firstName) => ({
  id, facility, source: "WhatsApp", stage: "NEW", notes: "Fictional notes", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  customer: { id, firstName, lastName: "Fixture", email: null, phone: null }, assignedTo: { id: "owner", name: "Fixture owner" },
  assignedToId: "owner", expectedMoveIn: null, nextActionAt: null, attribution: null, reservations: [], desiredUnitType: null,
});
const leads = [lead("m1", midpoint, "Midpoint"), lead("o1", other, "Other")];
let browser;
try {
  browser = await chromium.launch();
  for (const width of [1440, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const failures = [];
    const actions = [];
    page.on("pageerror", error => failures.push(error.message));
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    await page.route("**/api/v1/leads/**", async route => {
      const { pathname } = new URL(route.request().url());
      if (pathname.endsWith("/workspace")) {
        return route.fulfill({ json: { data: { leads, count: leads.length, facilities: [midpoint, other], staff: [] } } });
      }
      if (route.request().method() === "POST") {
        actions.push(pathname);
        assert.deepEqual(route.request().postDataJSON(), { context: "Sofa" });
        return route.fulfill({ json: { data: { reply: "When do you need space?" } } });
      }
      return route.fulfill({ json: { data: [] } });
    });
    await page.goto(origin);
    const queue = page.getByRole("region", { name: "Midpoint follow-up queue" });
    await queue.getByText("First response due").waitFor();
    assert.equal(await queue.getByText("Other Fixture").count(), 0);
    assert.equal(await queue.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await queue.getByRole("button", { name: "Midpoint Fixture" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Prepare a customer reply").click();
    assert.deepEqual(actions, []);
    await dialog.getByLabel("Storage context for AI (optional)").fill("Sofa");
    await dialog.getByRole("button", { name: "Generate AI draft" }).click();
    await dialog.getByText("Draft ready to edit.").waitFor();
    const reply = dialog.getByLabel("Reply to review and edit");
    assert.equal(await reply.inputValue(), "When do you need space?");
    await reply.fill("Hi there, what date would you need storage from?");
    await dialog.getByRole("button", { name: "Copy reviewed reply" }).click();
    await dialog.getByText(/Reply copied/).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "Hi there, what date would you need storage from?");
    assert.deepEqual(actions, ["/api/v1/leads/m1/reply-draft"]);
    await dialog.getByRole("button", { name: "Close enquiry" }).click();
    await page.getByRole("button", { name: "Other Fixture", exact: true }).click();
    assert.equal(await page.getByText("Prepare a customer reply").count(), 0);
    assert.deepEqual(failures, []);
    await page.close();
  }
  console.log("Passed Midpoint-only queue, draft editing and staff copy at desktop and mobile widths.");
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
