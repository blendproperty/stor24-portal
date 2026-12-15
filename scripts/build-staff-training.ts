import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { workflowGuides, pageHelp } from "../src/lib/guided-help";
import { guideAccessRules } from "../src/lib/guided-help-access";

// Update the reviewed source revisions when revising the training content.
const portalRevision = "e3b7e6fb2837e9d7d95a7b5422c1193dcbe2a7e0";
const websiteRevision = "92560e340941351d4736b82dce561aa50ccde735";
const publicPages = new Set([
  "/access/capture/[token]", "/access/capture/email", "/booking-price-review", "/forgot-password",
  "/invite/[token]", "/login", "/mfa-setup", "/my", "/my/booking-price-review", "/my/orders/[id]",
  "/paia", "/privacy", "/reset-password/[token]", "/setup/[token]", "/sign/[token]",
]);
const staffRoutes = readdirSync("src/app", { recursive: true }).map(String)
  .map(path => path.replaceAll("\\", "/"))
  .filter(path => path === "page.tsx" || path.endsWith("/page.tsx"))
  .map(path => path === "page.tsx" ? "/" : "/" + path.slice(0, -9))
  .filter(route => !publicPages.has(route));
const navigation = readFileSync("src/components/app-shell.tsx", "utf8");
const routes = [...new Set([...staffRoutes, ...Array.from(navigation.matchAll(/href: "([^"]+)"/g), m => m[1]), "/offline-workspace.html"])];
const guideIds = new Set(workflowGuides.map(guide => guide.id));
assert.equal(guideIds.size, workflowGuides.length, "Guide IDs must be unique");
for (const route of routes) {
  const entry = pageHelp.find(page => page.route === route);
  assert.ok(entry?.guideId && guideIds.has(entry.guideId), "Missing staff course coverage for " + route);
}

type Step = { title: string; body: string; screen: string; route: string; caution?: string; missing?: string; access?: string };
type Lesson = { id: string; title: string; category: string; description: string; steps: Step[]; audience?: string };
const firstCategories: Record<string, string> = {
  orientation: "Getting started", "access-restricted": "Getting started", settings: "Getting started",
  reservations: "Customer journey", "move-in": "Customer journey", "midpoint-job-cards": "Facility operations",
  "rent-reviews": "Money and accounts",
};
const entryOrder = ["orientation", "settings", "access-restricted", "leads", "tenants", "reservations",
  "walk-in-tablet", "unsigned-move-in", "assisted-signing", "move-in", "multi-unit-move-in", "move-in-training"];
function priority(id: string) {
  const index = entryOrder.indexOf(id);
  return index < 0 ? entryOrder.length : index;
}
function staffAccess(requirement: string, organisation: boolean) {
  if (requirement.includes("@owner") && !requirement.includes("|")) return "Organisation owner";
  if (requirement.includes("@owner|@manager")) return "Owner, manager or an eligible custom role";
  return organisation ? "Organisation-wide permission" : "Role and store permission";
}
// Academy navigation help is taught in the shell, outside the assessed syllabus.
const staffLessons: Lesson[] = workflowGuides.filter(guide => guide.id !== "training-academy").map(guide => {
  const access = guideAccessRules[guide.id];
  assert.ok(access, "Missing access policy for " + guide.id);
  assert.equal(access.steps.length, guide.steps.length, "Access policy needs review for " + guide.id);
  return {
    id: guide.id, title: guide.title, description: guide.description,
    category: firstCategories[guide.id] ?? guide.category ?? "Getting started",
    audience: staffAccess(access.base, Boolean(access.organisation)),
    steps: guide.steps.map(({ title, body, screen, route, caution, missing }, index) => ({
      title, body, screen, route, caution, missing,
      access: staffAccess(access.steps[index] || access.base, Boolean(access.organisation)),
    })),
  };
}).sort((a, b) => priority(a.id) - priority(b.id));

const settings = staffLessons.find(lesson => lesson.id === "settings");
assert.ok(settings, "Settings lesson missing");
const recovery = settings.steps.find(step => step.title === "Keep recovery codes securely");
assert.ok(recovery, "Recovery guidance needs review");
recovery.body = "Save your recovery codes securely when they are shown. Creating new recovery codes invalidates the old set. Staff two-step verification is required. If you lose the authenticator, use a recovery code or ask the authorised administrator to review the account recovery path.";

type CustomerStep = [title: string, body: string, screen: string, route: string, caution?: string];
function customer(id: string, title: string, category: string, description: string, steps: CustomerStep[]): Lesson {
  return { id, title, category, description, audience: "Customer journey · Staff reference",
    steps: steps.map(([title, body, screen, route, caution]) => ({ title, body, screen, route, caution })) };
}
const publicArea = "Public website & booking";
const tenantArea = "My STOR24";
const additions = [
  customer("public-find-storage", "Find a store and choose a unit", publicArea, "Help a customer compare storage, confirm the location and enter the right booking path.", [
    ["Choose the right type of storage", "From the main website, open the relevant personal, business, moving, student or micro-warehousing page. Use the storage size guide to discuss the amount of space needed.", "STOR24 website", "/"],
    ["Choose the facility", "Open the Melrose or Midpoint facility page and check the address, storage offering and current facility details. Use the contact page for questions the website cannot answer.", "Facility pages", "/storage/midpoint"],
    ["Check availability and price", "Use the booking unit finder to select the facility and review available options, the unit size and the displayed quote. Confirm the actual unit and quote on the saved booking before discussing an agreed price.", "Book storage", "/book"],
    ["Choose the appropriate next action", "Use the facilities or storage page to request a quote or a viewing when the customer is still deciding. A successful enquiry gives staff a lead to follow up. A booked or held unit should have its own reservation reference.", "Book storage or enquiry", "/book"],
  ]),
  customer("public-warehouse", "Handle a micro-warehousing enquiry or viewing", publicArea, "Guide a genuine business enquiry from the warehouse page to the appropriate staff follow-up.", [
    ["Open the relevant warehouse offering", "Use Micro-warehousing to inspect the facility and the spaces shown. Check whether the customer needs a viewing, a quote or a booking before selecting the form.", "Micro-warehousing", "/micro-warehousing"],
    ["Capture the genuine trading name", "For business storage, use the customer's actual company or trading name, including a sole trader's trading name when applicable. Send personal storage needs down the personal route.", "Micro-warehousing booking", "/micro-warehousing/book"],
    ["Confirm the request and follow up", "Record the customer's confirmed facility and space requirements. In Lead to lease, look for the saved enquiry before creating a manual lead. Confirm a viewing or booking separately from form submission.", "Lead to lease", "/leads"],
  ]),
  customer("public-reservation", "Reserve online and verify contact details", publicArea, "Follow the customer's booking reference from selection to the private next step.", [
    ["Review the quote and booking details", "Confirm the facility, unit, customer details and available move-in date on the booking journey. Review the displayed terms before the customer submits the request.", "Book storage", "/book"],
    ["Use the same booking after submission", "Keep the confirmation reference. If the customer closes the page or contacts the store, find the same reservation using the store and customer details before starting again.", "Reservations & holds", "/reservations"],
    ["Let the customer verify their contact details", "The customer follows their approved booking link and enters their own verification code. When a private session expires, return through the booking's verification flow.", "Verify reservation", "/book/verify-reservation", "Ask the customer to enter their own code privately. Keep codes and private booking links out of shared notes."],
    ["Read back the booking state", "Check where the saved booking stands before starting ID, signing or payment. A contact code verifies a contact channel. Read agreement, provider outcome and key handover separately.", "Reservations & holds", "/reservations"],
  ]),
  customer("public-sign-payment", "Guide online identity, signing and payment", publicArea, "Explain the customer's own actions and the checks staff complete before key handover.", [
    ["Use the private ID step", "The customer uses the approved booking ID route and follows the displayed instructions. Explain why staff review the evidence and when the original ID should be brought to the store.", "Booking identity", "/book/identity", "Use the private form. Avoid chat, email attachments and shared screenshots for identity images."],
    ["Review and sign the correct agreement", "The customer opens their own agreement link, checks the parties, unit, dates and amounts, then completes the guided signature process. Staff use the saved signed copy and the original record for their checks.", "Storage agreement", "/book/lease/[token]"],
    ["Check the payment outcome separately", "Use the payment option displayed for that booking. A hosted result, a sandbox result and a signed bank mandate mean different things. Staff should verify a real allocated receipt or follow the authorised Finance path before proceeding.", "Payment result and staff payment review", "/pay/netcash/result"],
    ["Prepare handover at the store", "Use the exact signed booking in Move in to check the agreed date, recorded payment, identity, required photo and physical unit. The approved access setup and physical reader check remain separate steps.", "Move in", "/operations/move-in"],
  ]),
  customer("tenant-sign-in-documents", "Sign in to My STOR24 and find account documents", tenantArea, "Help a tenant find the right unit, statement, invoice or signed agreement.", [
    ["Open the correct invitation", "The tenant follows the approved My STOR24 invitation and uses their own verified sign-in details. If delivery fails, staff check the saved contact and communication history for the same tenant.", "My STOR24", "/my"],
    ["Select the unit and account", "In My STOR24, choose the relevant unit from the displayed units. Check the account shown before comparing a balance or opening documents.", "My STOR24", "/my"],
    ["Find the stored document", "Open the documents area for the selected unit or account. Look for the saved signed agreement, issued invoice or payment receipt. If one is missing, staff check the source record and issuing or delivery status.", "Documents", "/my"],
    ["View a statement for the correct dates", "Under Your statements, choose From and To, then View statement. Compare opening and closing balances and transactions before using Download PDF or Email secure link to me.", "Your statements", "/my"],
  ]),
  customer("tenant-payments-orders", "Follow payments, costs and supply orders in My STOR24", tenantArea, "Read payment and mandate evidence, review agreed prices and distinguish paid orders from requests.", [
    ["Review the correct account and request", "Select the relevant account and review any available payment request against the amount and reference. Use the shown payment route and check the outcome against verified account activity.", "My STOR24", "/my"],
    ["Review a negotiated booking price", "Use the online price review link for the exact booking. Read the old and proposed figures and return to the relevant booking when the review is resolved. Staff check the saved decision before proceeding.", "Booking price review", "/my/booking-price-review"],
    ["Treat bank authority as a separate action", "Use the displayed mandate route when available. If a signed mandate copy is being retrieved, check its saved status later. A mandate authorises its specified payment method and is separate from evidence of funds received.", "Documents and bank mandate", "/my"],
    ["Check paid-order status at collection", "Open the order and use its actual payment and fulfilment evidence when arranging collection. Earlier supply requests are shown separately. Store staff verify the actual paid order and record the items supplied.", "My STOR24 order", "/my/orders/[id]"],
  ]),
];
const warehouse: Lesson = {
  id: "warehouse-performance", title: "Read Midpoint warehouse performance", category: "Reports and oversight",
  description: "Interpret capacity, occupancy by area and net new agreed rent for the selected period.",
  audience: "Midpoint operations or move-in authority",
  steps: [
    { title: "Open the Midpoint dashboard", body: "Choose Store 1 – Midpoint where your role permits, then find Warehouse performance. Area is measured in square metres. The unit-count occupancy gauge is a separate measure.", screen: "Dashboard", route: "/" },
    { title: "Compare capacity and occupied area", body: "Review confirmed leasable capacity, occupied area and remaining unoccupied area. A space included in remaining area can still be reserved or unavailable. Check Units & rates for the actual unit.", screen: "Dashboard", route: "/" },
    { title: "Check the reporting period and evidence", body: "The agreed rent view defaults to the current South African month. Use an inclusive date range when needed. It uses the first confirmed handover and the original agreed rate. Review incomplete area, handover or lease evidence with the authorised team.", screen: "Dashboard", route: "/", caution: "The agreed rent figure is separate from invoiced rent, arrears and actual cash collected." },
  ],
};

const lessons = [...staffLessons, warehouse, ...additions];
const catalogue = {
  lessons, staffTutorials: staffLessons.length, staffRoutes: routes.length, portalRevision, websiteRevision,
};
const base64 = (file: string) => readFileSync("public/brand/" + file).toString("base64");
const asset = {
  lightLogo: base64("stor24-logo-white.svg"),
  darkLogo: base64("stor24-logo-dark.svg"),
};
function replaceBetween(text: string, open: string, close: string, value: string) {
  const start = text.indexOf(open);
  const end = text.indexOf(close, start + open.length);
  assert.ok(start >= 0 && end > start, "Training template marker missing: " + open);
  return text.slice(0, start + open.length) + "\n" + value + "\n" + text.slice(end);
}
// The checked-in file named Satoshi-Variable.ttf has no variation axis.
// Use the portal's verified regular, medium and bold Satoshi webfonts.
const fontFaces = [400, 500, 700].map(weight =>
  "@font-face{font-family:Satoshi;src:url(data:font/woff2;base64," +
  base64("Satoshi-Handover-" + weight + ".woff2") +
  ") format('woff2');font-weight:" + weight + ";font-display:swap}"
);
const logoAssets = ":root{--logo-white:url(data:image/svg+xml;base64," + asset.lightLogo +
  ");--logo-dark:url(data:image/svg+xml;base64," + asset.darkLogo + ")}";
const serializedBrand = [...fontFaces, logoAssets].join("\n");
for (const filename of ["docs/STOR24_STAFF_TRAINING.html", "docs/STOR24_OPERATIONS_TRAINING.html"]) {
  let text = readFileSync(filename, "utf8").replaceAll("\r\n", "\n");
  text = replaceBetween(text, "/* BEGIN OFFICIAL ASSETS */", "/* END OFFICIAL ASSETS */", serializedBrand);
  if (filename.includes("OPERATIONS")) {
    text = replaceBetween(text, '<script type="application/json" id="catalogue">', "</script>",
      JSON.stringify(catalogue, null, 2).replaceAll("<", "\\u003c"));
  }
  writeFileSync(filename, text);
}
console.log(lessons.length + " lessons, " + lessons.reduce((sum, lesson) => sum + lesson.steps.length, 0) +
  " steps, " + routes.length + " staff route and navigation surfaces checked");
