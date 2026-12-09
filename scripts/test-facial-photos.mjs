import { build } from "esbuild";
import { chromium, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
import { require as requireTypeScript } from "tsx/cjs/api";

const { stor24AccessPhotoEmail } = requireTypeScript("../src/lib/email-templates.ts", import.meta.url);
const emailToken = "s".repeat(43);
const bundle = await build({ entryPoints:["tests/browser/facial-photos-fixture.jsx"], bundle:true, write:false, format:"esm", jsx:"automatic", loader:{".css":"empty"}, plugins:[{name:"image-fixture",setup(build){
  build.onResolve({filter:/^next\/image$/},()=>({path:"image",namespace:"photo-fixture"}));
  build.onLoad({filter:/^image$/,namespace:"photo-fixture"},()=>({contents:"import React from 'react'; export default function Image({unoptimized,...props}) { return React.createElement('img',props); }",loader:"js",resolveDir:process.cwd()}));
}},{name:"navigation-fixture",setup(build){build.onResolve({filter:/^next\/navigation$/},()=>({path:"navigation",namespace:"fixture"}));build.onLoad({filter:/.*/,namespace:"fixture"},()=>({contents:"export const useRouter = () => ({refresh: () => {}});",loader:"js"}));}}] });
const css = (await Promise.all(["src/app/globals.css","src/styles/stor24-brand.css","src/styles/tenant-portal.css","src/styles/facial-access.css"].map(path=>readFile(path,"utf8")))).join("\n").replace('@import "tailwindcss";',"");
const server=createServer(async(req,res)=>{
  if (/^\/brand\/Satoshi-Handover-(400|500|700)\.woff2$/.test(req.url)) { res.setHeader("Content-Type","font/woff2"); return res.end(await readFile(`public${req.url}`)); }
  if(req.url==="/fixture.js"){res.setHeader("Content-Type","text/javascript");return res.end(bundle.outputFiles[0].text);}
  if(req.url==="/fixture.css"){res.setHeader("Content-Type","text/css");return res.end(css);}
  if (req.url === "/brand/stor24-logo-official-email-20260909.png") {
    res.setHeader("Content-Type", "image/png");
    return res.end(await readFile("public/brand/stor24-logo-official-email-20260909.png"));
  }
  if (req.url === "/sample-photo-email") {
    const url = new URL(`/access/capture/email#${emailToken}`, `http://127.0.0.1:${server.address().port}`);
    res.setHeader("Content-Type", "text/html");
    return res.end(stor24AccessPhotoEmail(url).html);
  }
  res.setHeader("Content-Type","text/html");res.end('<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>');
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const browser=await chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? {channel:process.env.PLAYWRIGHT_CHANNEL} : {});
const base=`http://127.0.0.1:${server.address().port}`, errors=[], writes=[];
let available=false, tenantPhoto=null;
const tenantWrites=[];
try {
  const page=await browser.newPage();
  page.on("pageerror",error=>errors.push(error.message));
  await page.route("**/api/access/capture", route => {
    assert.equal(route.request().method(), "POST");
    assert.equal(route.request().postData(), emailToken);
    return route.fulfill({ json: { data: {
      name: "Sample Tenant", policyHash: "fixture", retentionHours: 72,
      notice: "You can review your photo before submitting.", consentLabel: "I consent to the use of my photo",
    } } });
  });
  for (const width of [720, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base + "/sample-photo-email");
    const upload = page.getByRole("link", { name: "Upload my access photo", exact: true });
    const bounds = await upload.boundingBox();
    assert.ok(bounds && bounds.height >= 46 && bounds.x + bounds.width <= width);
    await expect(upload).toHaveCSS("background-color", "rgb(255, 107, 34)");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await upload.click();
    await expect(page.getByRole("heading", { name: "Photograph for Sample Tenant" })).toBeVisible();
    await expect(page).toHaveURL(base + "/access/capture/email");
  }
  await page.route("**/api/v1/access/photo-control",route=>route.fulfill({json:{data:{enabled:false,version:0,canToggle:true,storageReady:true,maintenanceReady:true,reviewStatus:"Interim  -  awaiting review"}}}));
  await page.goto(base);await expect(page.getByText("Photo collection disabled",{exact:true})).toBeVisible();
  await expect(page.getByText("Automatic activation from this photo queue is not connected to Hikvision yet. An approved photo does not grant gate access.",{exact:true})).toBeVisible();
  await expect(page.getByRole("switch",{name:"Photo collection"})).toHaveAttribute("aria-checked","false");
  await page.goto(base+"?readonly");await expect(page.getByRole("switch")).toHaveCount(0);await expect(page.getByText("Only the owner can change this",{exact:true})).toBeVisible();
  await page.goto(base+"?policy");await expect(page.getByText("Gate activation unavailable",{exact:true})).toBeVisible();
  await page.route("**/api/tenant/access-photo**",route=>{
    if(route.request().method()!=="GET") { tenantWrites.push(route.request().method()); assert.match(route.request().postData(), /camera-photo\.png/); return route.fulfill({status:409,json:{error:"Your booking has changed. Please refresh before continuing."}}); }
    return route.fulfill({json:{data:{available,policy:available?{version:"ci",hash:"ci-hash",notice:"Synthetic browser fixture. This is not legal wording or a real consent record.",consentLabel:"Preview only — consent wording awaiting legal approval.",retentionHours:24,alternativeContact:"Speak to the training store."}:null,photo:tenantPhoto}}});
  });
  await page.route("**/api/tenant/legacy-access-photo**",route=>route.fulfill({json:{data:{available:true,policy:{version:"unit58-primary-photo-only-trial-2026-11-16",hash:"trial-hash",notice:"Synthetic Unit 58 primary photo trial with no provider access.",consentLabel:"I consent to the photo-only trial",retentionHours:1,alternativeContact:"Test store"},photo:null}}}));
  await page.route("**/api/v1/access/photos**",async route=>{
    if(route.request().method()==="POST") {writes.push(route.request().url());return route.fulfill({status:409,json:{error:"This photograph has changed or expired. Refresh before continuing."}});}
    return route.fulfill({contentType:"image/png",body:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jMioAAAAASUVORK5CYII=","base64")});
  });
  await mkdir("output/facial-access",{recursive:true});
  for(const width of [1440,390]) {
    await page.setViewportSize({width,height:1000});await page.goto(base);await page.evaluate(()=>document.fonts.ready);
    await expect(page.getByText("No booking photographs queued")).toBeVisible();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    assert.equal(await page.locator(".face-steps p").first().evaluate(el=>getComputedStyle(el).fontWeight),"400");
    await page.screenshot({path:`output/facial-access/${width}.png`,fullPage:true});
  }
  await page.goto(`${base}?photo`);await expect(page.getByRole("button",{name:"Approve photo"})).toBeDisabled();
  await page.getByRole("button",{name:"View privately"}).click();await expect(page.getByRole("img")).toBeVisible();
  await page.getByRole("button",{name:"Approve photo"}).click();await expect(page.getByText("This photograph has changed or expired. Refresh before continuing.")).toBeVisible();
  await expect(page.getByRole("img")).toHaveCount(0);assert.equal(writes.length,1);
  await page.goto(`${base}?photo&readonly`);await expect(page.getByRole("button",{name:"View privately"})).toHaveCount(0);
  await page.goto(`${base}?tenant`);await expect(page.getByText("Your store will arrange this step with you as part of your move-in.",{exact:false})).toBeVisible();await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await page.goto(`${base}?primary-trial`);await expect(page.getByText("Test your photograph capture.")).toBeVisible();await expect(page.getByText("This trial does not activate precinct access.")).toBeVisible();await expect(page.getByLabel('Take an access photograph')).toHaveAttribute('capture','user');
  await page.setViewportSize({width:390,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  await page.screenshot({path:'output/facial-access/primary-trial-390.png',fullPage:true});
  await page.goto(`${base}?tenant`);
  await page.screenshot({path:'output/facial-access/tenant-redesign-held.png',fullPage:true});
  available=true;await page.reload();await expect(page.locator('input[type="checkbox"]')).not.toBeChecked();
  await expect(page.locator('input[name="policyHash"]')).toHaveValue("ci-hash");
  await expect(page.getByRole('button',{name:'Submit photograph',exact:true})).toBeDisabled();
  await expect(page.getByLabel('Take an access photograph')).toHaveAttribute('capture','user');
  await page.getByLabel('Take an access photograph').setInputFiles({name:'camera-photo.png',mimeType:'image/png',buffer:Buffer.from('fixture')});
  await expect(page.getByText('camera-photo.png',{exact:true})).toBeVisible();
  for (const width of [1440,768,390,320]) {
    await page.setViewportSize({width,height:1000}); await page.evaluate(()=>document.fonts.ready);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    assert.equal(await page.locator('.face-submit').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 90, 10)');
    await page.screenshot({path:`output/facial-access/tenant-redesign-${width}.png`,fullPage:true});
  }
  await page.getByLabel('Choose your access photograph').setInputFiles({name:'training-photo.png',mimeType:'image/png',buffer:Buffer.from('fixture')});
  await expect(page.getByText('training-photo.png',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Submit photograph',exact:true}).click();
  assert.equal(await page.locator('input[name="consent"]').evaluate(el=>el.validity.valueMissing),true);
  assert.equal(tenantWrites.length,0);
  await expect(page.getByText('Synthetic browser fixture.',{exact:false})).toBeVisible();
  await page.getByText('How we use your photograph',{exact:true}).click();
  await expect(page.getByText('Synthetic browser fixture.',{exact:false})).toBeHidden();
  await page.getByRole('button',{name:'Refresh status',exact:true}).click();
  await expect(page.getByText('Add your photograph',{exact:true})).toBeVisible();
  await expect(page.locator('input[type="checkbox"]')).not.toBeChecked();
  await page.getByLabel('Take an access photograph').setInputFiles({name:'camera-photo.png',mimeType:'image/png',buffer:Buffer.from('fixture')});
  await page.locator('input[type="checkbox"]').check();
  await page.getByRole('button',{name:'Submit photograph',exact:true}).click();
  await expect(page.getByRole('alert')).toHaveText('Your booking has changed. Please refresh before continuing.');
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  assert.deepEqual(tenantWrites,['POST']);
  tenantPhoto={version:1,status:'PENDING_PROVIDER',expiresAt:'2099-10-01T12:00:00Z',erasedAt:null};
  await page.getByRole('button',{name:'Refresh status',exact:true}).click();
  await expect(page.getByRole('status')).toHaveText('Move-in recorded · access activation pending');
  await expect(page.getByRole('button',{name:'Withdraw consent and remove my photo'})).toBeVisible();
  const emailRequests=[];
  await page.route("**/api/v1/access/hikcentral-customer-access**", route => route.fulfill({json:{data:{grants:[],blockers:[]}}}));
  await page.route("**/api/v1/access/hikcentral-face", route => {
    emailRequests.push(route.request().postDataJSON());
    return route.fulfill({json:{data:{expiresAt:"2099-10-01T12:00:00Z"}}});
  });
  for(const width of [1440,390,320]) {
    await page.setViewportSize({width,height:900});
    await page.goto(base+"?requests");
    await expect(page.getByRole("button",{name:"Email photo link"})).toBeDisabled();
    await expect(page.getByText("Email sending is off until the remote consent notice and retention settings are configured.")).toBeVisible();
    await page.getByRole("searchbox",{name:"Find customer"}).fill("Taylor");
    await page.getByRole("button",{name:/Taylor Prospect/}).click();
    await expect(page.getByRole("heading",{name:"Taylor Prospect"})).toBeVisible();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({path:"output/facial-access/customer-requests-"+width+".png"});
  }
  await page.goto(base+"?requests&policy");
  await page.getByRole("button",{name:/Jordan Customer/}).click();
  await expect(page.getByText("S24EXAMPLE",{exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Email photo link"})).toBeDisabled();
  await expect(page.getByText("Save the customer’s email on their STOR24 record first.")).toBeVisible();
  await page.getByRole("button",{name:/Taylor Prospect/}).click();
  await page.getByLabel("Store",{exact:true}).selectOption("ci-second");
  await expect(page.getByRole("button",{name:"Email photo link"})).toBeDisabled();
  await expect(page.getByText("Email photo links are off for this store.")).toBeVisible();
  await page.getByLabel("Store",{exact:true}).selectOption("ci-midpoint");
  page.once("dialog",dialog=>dialog.dismiss());
  await page.getByRole("button",{name:"Email photo link"}).click();
  assert.equal(emailRequests.length,0);
  page.once("dialog",dialog=>dialog.accept());
  await page.getByRole("button",{name:"Email photo link"}).click();
  await expect(page.getByText("Photo link sent to the customer’s saved email.",{exact:false})).toBeVisible();
  assert.deepEqual(emailRequests,[{action:"email-photo",customerId:"ci-prospect",facilityId:"ci-midpoint",version:0}]);
  assert.deepEqual(errors,[]);console.log("Facial access: orange email button opens the upload form at desktop and phone widths; queue, policy and photo requests passed.");
} finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
