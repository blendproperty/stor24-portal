import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
const bundle=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {CustomerOperationsWorkspace} from './src/components/customer-operations-workspace';createRoot(document.getElementById('root')).render(<CustomerOperationsWorkspace initialCustomerId='syn-2'/>);`,resolveDir:process.cwd(),loader:'jsx'},bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'fixture',setup(b){
 b.onResolve({filter:/^next\/link$/},a=>({path:a.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:"import React from 'react';export default function Link(p){return React.createElement('a',p)}",loader:'jsx',resolveDir:process.cwd()}));
}}]});
const css=(await Promise.all(['src/app/globals.css','src/styles/stor24-brand.css','src/styles/staff-workspace.css'].map(p=>readFile(p,'utf8')))).join('\n').replace('@import "tailwindcss";','');
const server=createServer((req,res)=>{res.setHeader('content-type',req.url==='/app.js'?'text/javascript':'text/html');res.end(req.url==='/app.js'?bundle.outputFiles[0].text:`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch();await mkdir('output/customer-read-recovery',{recursive:true});
const customer={id:'syn-2',type:'INDIVIDUAL',firstName:'Synthetic',lastName:'Customer',companyName:null,email:'test@example.invalid',phone:null,identityRef:'SYNTHETIC-ONLY',taxNumber:null,dateOfBirth:null,notes:null,billingAddress:null,alternateContact:null,workContact:null,emergencyContact:null,communicationConsent:null,tenancies:[],leads:[],reservations:[]};
try {for(const width of [1440,390,320]) {
 const page=await browser.newPage({viewport:{width,height:1000}});const errors=[];let mode='network',reads=0,writes=0;page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/v1/customers/*/history**',route=>route.fulfill({json:{data:{entries:[],nextCursor:null,facilities:[],writableFacilities:[],visibility:{communications:true,collections:true},legacyNotes:null}}}));
 let documentsUnavailable = true, invoiceSent = false;
 const invitations = [];
 const sends = [];
 await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
 await page.route("**/api/v1/accounts/syn-account/invitation", route => {
   assert.equal(route.request().method(), "POST");
   const invitation = route.request().postDataJSON();
   invitations.push(invitation);
   return route.fulfill({ json: { message: `Invitation sent using ${invitation.channel}.` } });
 });
 await page.route("**/api/v1/accounts/syn-account/documents", route => {
   sends.push(route.request().postDataJSON());
   invoiceSent = true;
   return route.fulfill({status: 201, json: {data: {ok: true, documentId: "saved-invoice"}}});
 });
 await page.route("**/api/v1/access/hikcentral-face", route => {
   sends.push(route.request().postDataJSON());
   return route.fulfill({json: {data: {expiresAt: "2026-12-10T12:00:00Z"}}});
 });
 await page.route('**/api/v1/customers/syn-2/documents', route => {
  if (documentsUnavailable) return route.fulfill({ status: 500 });
  const common = { date: '2026-12-08T13:20:00.000Z', facility: 'Midpoint', account: 'SYN-ACCOUNT', format: 'PDF' };
  return route.fulfill({ json: {
   moveInInvoices: invoiceSent ? [] : [{ accountId: "syn-account", account: "SYN-ACCOUNT", facility: "Midpoint", balance: "0.00", lines: [{ id: "move-in-charge", amount: "4500.00", tax: "586.96" }] }],
   welcomeAccountId: "syn-account",
   welcomeWhatsApp: { phone: "+27000000000", blockedReason: null },
   photoStores: [{ id: "store-a", name: "Midpoint", version: 0 }],
   data: [
   { ...common, id: 'signed-paper', type: 'LEASE_AGREEMENT', reference: null, status: 'SIGNED' },
   ...(invoiceSent ? [{ ...common, id: 'saved-invoice', type: 'INVOICE', reference: 'INV-SYN', status: 'SENT' }] : []),
   { ...common, id: 'saved-statement', type: 'STATEMENT', reference: 'STM-SYN', format: 'HTML', status: 'SENT' },
  ] } });
 });
 await page.route('**/api/v1/customers/syn-1/documents', route => route.fulfill({ json: { data: [] } }));
 await page.route('**/api/v1/leasing/customers',async route=>{
  if(route.request().method()!=='GET'){writes++;mode='500';const raw=route.request().postDataJSON();return route.fulfill({status:200,json:{data:{...(raw.data??raw),id:'syn-2'}}});} reads++;
  if(mode==='network')return route.abort();if(mode==='hold')return;
  if(['401','403','500'].includes(mode))return route.fulfill({status:Number(mode),json:{error:{message:'Fixture'}}});
  if(mode==='malformed')return route.fulfill({json:{data:{}}});
  if(mode==='nested')return route.fulfill({json:{data:[{...customer,tenancies:[{}]}]}});
  const activeTenancy = { id: "syn-tenancy", status: "ACTIVE", handedOver: true, startDate: "2026-12-08T00:00:00.000Z", endDate: null, facility: { name: "Midpoint" }, account: { accountNumber: "SYN-1", balance: "0.00" }, occupancies: [] };
  return route.fulfill({json:{data:mode==='empty'?[]:[{...customer,id:'syn-1',firstName:'Another',tenancies:[activeTenancy]},customer]}});
 });
 await page.goto(`http://127.0.0.1:${server.address().port}`);
 const reload=page.getByRole('button',{name:'Reload customer records',exact:true});
 await expect(page.getByRole('alert')).toContainText('could not be loaded');await expect(page.getByText('No tenants found. Lead records remain in Lead to lease.')).toHaveCount(0);await expect(page.getByRole('button',{name:'Add customer',exact:true})).toBeDisabled();
 for(const failure of ['500','malformed','nested','network']){mode=failure;await reload.click();await expect(page.getByRole('alert')).toContainText('could not be loaded');await expect(reload).toBeEnabled();}
 mode='hold';await page.clock.install();await reload.click();await expect(page.getByRole('button',{name:'Loading customer records…'})).toBeDisabled();await page.clock.fastForward(21000);await expect(reload).toBeEnabled();
 mode='success';await reload.click();await expect(page.getByRole('heading',{name:'Synthetic Customer',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Edit details'}).click();await expect(page.getByRole('dialog')).toBeVisible();await page.getByRole('button',{name:'Cancel',exact:true}).click();
 mode='403';await reload.click();await expect(page.getByRole('alert')).toContainText('administrator');await expect(page.getByText('SYNTHETIC-ONLY')).toHaveCount(0);await expect(page.getByRole('button',{name:'Edit details'})).toHaveCount(0);
 mode='401';await reload.click();await expect(page.getByRole('link',{name:'Sign in again'})).toHaveAttribute('href','/login?next=%2Ftenants');
 mode='empty';await reload.click();await expect(page.getByText('No tenants found. Lead records remain in Lead to lease.')).toBeVisible();
 mode='success';await reload.click();await expect(page.getByRole('heading',{name:'Synthetic Customer',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Edit details'}).click();await page.getByRole('button',{name:'Save customer',exact:true}).click();await expect(page.getByText('Customer details updated.')).toBeVisible();await expect(page.getByRole('alert')).toContainText('could not be loaded');assert.equal(writes,1);
 mode='success';await reload.click();await expect(page.getByRole('heading',{name:'Synthetic Customer',exact:true})).toBeVisible();assert.equal(writes,1);assert.ok(reads>8);assert.deepEqual(errors,[]);
 await page.getByRole('button', { name: 'Documents', exact: true }).click();
 const savedDocuments = page.getByRole('region', { name: 'Saved tenancy documents' });
 await expect(savedDocuments.getByRole('alert')).toContainText('Saved documents could not be loaded.');
 documentsUnavailable = false;
 await savedDocuments.getByRole('button', { name: 'Retry' }).click();
 await expect(savedDocuments.getByRole('link', { name: 'Download signed lease agreement (PDF)' })).toHaveAttribute('href', '/api/v1/documents/signed-paper/signed');
 const emailActions = page.getByRole("region", { name: "Send to tenant" });
 const signIn = "https://portal.stor24.co.za/my";
 await emailActions.getByRole("button", { name: "Copy sign-in link" }).click();
 await expect(page.locator(".tenant-document-status")).toHaveText("My STOR24 sign-in link copied.");
 assert.equal(await page.evaluate(() => navigator.clipboard.readText()), signIn);
 const welcome = emailActions.getByRole("button", { name: "Send email", exact: true });
 for (const [button, channel] of [[welcome, "email"], [emailActions.getByRole("button", { name: "Send WhatsApp" }), "whatsapp"], [emailActions.getByRole("button", { name: "Send both" }), "both"]]) {
   await button.click();
   await expect(page.locator(".tenant-document-status")).toHaveText(`Invitation sent using ${channel}.`);
   const { attemptId, ...payload } = invitations.at(-1);
   assert.match(attemptId, /^[a-f0-9-]{36}$/);
   assert.deepEqual(payload, { customerId: "syn-2", channel, email: "test@example.invalid", phone: channel === "email" ? null : "+27000000000" });
 }
 assert.equal(invitations.length, 3);
 const emailInvoice = emailActions.getByRole("button", { name: "Email move-in invoice for Midpoint, account SYN-ACCOUNT", exact: true });
 const emailPhoto = emailActions.getByRole("button", { name: "Email photo link for Midpoint", exact: true });
 await expect(emailInvoice).toBeVisible();
 await expect(emailPhoto).toBeVisible();
 const invoiceBounds = await emailInvoice.boundingBox();
 const photoBounds = await emailPhoto.boundingBox();
 for (const bounds of [invoiceBounds, photoBounds]) {
  assert.ok(bounds && bounds.height >= 46 && bounds.x >= 0 && bounds.x + bounds.width <= width);
 }
 if (width === 1440) assert.ok(photoBounds.x >= invoiceBounds.x + invoiceBounds.width + 16);
 else assert.ok(photoBounds.y >= invoiceBounds.y + invoiceBounds.height + 16);
 page.once("dialog", dialog => dialog.dismiss());
 await emailInvoice.click();
 assert.equal(sends.length, 0);
 page.once("dialog", dialog => dialog.accept());
 await emailInvoice.click();
 await expect(page.locator(".tenant-document-status")).toContainText("Invoice emailed and saved");
 await expect(emailInvoice).toHaveCount(0);
 assert.deepEqual(sends[0], { documentType: "INVOICE", recipientEmail: "test@example.invalid", ledgerEntryIds: ["move-in-charge"] });
 page.once("dialog", dialog => dialog.accept());
 await emailPhoto.click();
 await expect(page.locator(".tenant-document-status")).toContainText("Access photo link emailed");
 assert.deepEqual(sends[1], { action: "email-photo", customerId: "syn-2", facilityId: "store-a", version: 0, recipientEmail: "test@example.invalid" });
 await expect(savedDocuments.getByRole('link', { name: 'Download invoice (PDF)' })).toHaveAttribute('href', '/api/v1/customers/syn-2/documents?download=saved-invoice');
 await expect(savedDocuments.getByRole('link', { name: 'Download statement (HTML)' })).toHaveAttribute('href', '/api/v1/customers/syn-2/documents?download=saved-statement');
 await expect(page.getByRole('heading', { name: 'Signed booking agreements' })).toBeVisible();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 const chooseCustomer = page.getByRole('button', { name: 'Choose customer', exact: true });
 if (await chooseCustomer.isVisible()) await chooseCustomer.click();
 await page.getByRole('button', { name: /Another Customer/ }).click();
 await page.getByRole('button', { name: 'Documents', exact: true }).click();
 await expect(savedDocuments.getByText('No saved tenancy documents available.')).toBeVisible();
 await expect(welcome).toHaveCount(0);
 await expect(emailInvoice).toHaveCount(0);
 await expect(emailPhoto).toHaveCount(0);
 await expect(emailActions.getByText(/My STOR24 invitations require an active tenancy/)).toBeVisible();
 await expect(savedDocuments.getByText('INV-SYN')).toHaveCount(0);
 await page.screenshot({path:'output/customer-read-recovery/'+width+'.png'});await page.close();
} console.log('PASS: customer read failures, malformed/nested, timeout, empty, deep link, denied data clearing, sign-in and GET-only saved-record recovery at1440/390/320px');}finally{await browser.close();await new Promise(r=>server.close(r));}
