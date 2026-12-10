import { appendFileSync } from "node:fs";

const host = "https://content.twilio.com";
const name = "stor24_mystor_account_invitation_v1";
const body = "My STOR24 is your online storage account. Check your balance and find your signed lease, issued invoices, receipts and statements as they become available. Use your registered email to request a one-time sign-in code.";
const button = { type: "URL", title: "Open My STOR24", url: "https://portal.stor24.co.za/my" };
const type = "twilio/call-to-action";

async function main() {
  const [action] = process.argv.slice(2);
  if (!["submit", "status", "activate"].includes(action)) throw Error("Invalid template action.");
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, GITHUB_OUTPUT } = process.env;
  if (!/^AC[0-9a-f]{32}$/i.test(TWILIO_ACCOUNT_SID ?? "") || !TWILIO_AUTH_TOKEN) throw Error("Twilio account credentials are unavailable.");
  const authorization = "Basic " + Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString("base64");
  async function api(path, payload) {
    const url = new URL(path, host);
    if (url.origin !== host || !url.pathname.startsWith("/v1/Content")) throw Error("Unexpected content endpoint.");
    const response = await fetch(url, {
      method: payload ? "POST" : "GET",
      headers: { authorization, ...(payload ? { "content-type": "application/json" } : {}) },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(20_000), redirect: "error",
    });
    const data = await response.json();
    if (!response.ok) throw Error(`Twilio Content API returned HTTP ${response.status}${Number.isInteger(data.code) ? ` (code ${data.code})` : ""}.`);
    return data;
  }

  const matches = [];
  let next = "/v1/Content?PageSize=100";
  for (let page = 0; next && page < 30; page++) {
    const contents = await api(next);
    matches.push(...contents.contents.filter(item => item.friendly_name === name));
    next = contents.meta?.next_page_url;
  }
  if (next || matches.length > 1) throw Error("The template could not be identified uniquely.");
  let existing = matches[0];
  if (!existing && action === "submit") {
    existing = await api("/v1/Content", { friendly_name: name, language: "en", types: { [type]: { body, actions: [button] } } });
  }
  if (!existing || !/^HX[0-9a-f]{32}$/i.test(existing.sid)) throw Error("The template has not been created.");
  const content = existing.types?.[type];
  const actualButton = content?.actions?.[0];
  if (existing.account_sid !== TWILIO_ACCOUNT_SID || existing.language !== "en" || content?.body !== body ||
    content?.actions?.length !== 1 || actualButton?.type?.toUpperCase() !== button.type ||
    actualButton?.title !== button.title || actualButton?.url !== button.url) {
    throw Error("The saved template differs from the My STOR24 invitation.");
  }
  const path = `/v1/Content/${existing.sid}/ApprovalRequests`;
  let approval = (await api(path)).whatsapp;
  if (action === "submit" && (!approval?.status || approval.status.toLowerCase() === "unsubmitted")) {
    approval = await api(`${path}/whatsapp`, { name, category: "UTILITY" });
  }
  const status = approval?.status?.toLowerCase() ?? "unsubmitted";
  const category = approval?.category?.toUpperCase() ?? "unassigned";
  console.log(`My STOR24 template ${existing.sid} | ${status} | ${category}`);
  if (approval?.rejection_reason && status === "rejected") {
    console.log("Provider rejection: " + approval.rejection_reason.replace(/[\r\n]/g, " ").slice(0, 300));
  }
  if (action === "activate" && (status !== "approved" || category !== "UTILITY")) throw Error("Only an approved Utility template can be activated.");
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `sid=${existing.sid}\nstatus=${status}\n`);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
