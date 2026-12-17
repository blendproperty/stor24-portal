import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
const document = await PDFDocument.create();
document.addPage().drawText('Synthetic paper lease');
const scan = Buffer.from(await document.save());
const bundle = await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{LeaseSigningSession}from'./src/components/lease-signing-session';createRoot(document.getElementById('root')).render(<LeaseSigningSession documentId="test-document" preferPaper={location.search==="?mode=paper"}/>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'esm',jsx:'automatic'});
const css=(await Promise.all(['src/app/globals.css','src/styles/stor24-brand.css','src/styles/staff-workspace.css'].map(p=>readFile(p,'utf8')))).join('\n').replace('@import "tailwindcss";','');
let failed=false, complete=false, dispatch=false, prepared=0, mandatePrepared=0, paperSaved=false, rejectPaper=false;
const context={paperUploadAvailable:true,paperCustomer:'Example customer',paperUnit:'075',accountId:'account /1',reservationId:'booking',leadId:'lead',paymentMethod:'DEBIT_ORDER',completed:false,signers:[{name:'Example customer',order:1,status:'PENDING',signingUrl:'https://signing.example.invalid/sign/test-only'}]};
const workspaceFont = await readFile('public/brand/Satoshi-Variable.ttf');
const server=createServer(async(req,res)=>{
  if(req.url==='/workspace-font.ttf'){res.setHeader('content-type','font/ttf');return res.end(workspaceFont);}
  if(req.url==='/app.js'){res.setHeader('content-type','text/javascript');return res.end(bundle.outputFiles[0].text);}
  if(req.url.startsWith('/api/')){res.setHeader('content-type','application/json');
    if (req.url.endsWith('/paper-agreement') && req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (req.headers['x-stor24-paper-confirmed'] !== 'true' || !Buffer.concat(chunks).equals(scan)) {
        res.statusCode = 422;
        return res.end(JSON.stringify({error:{message:'The test PDF and confirmation must be sent.'}}));
      }
      if (rejectPaper) {
        res.statusCode = 502;
        return res.end(JSON.stringify({error:{message:'The electronic link could not be confirmed closed.'}}));
      }
      paperSaved = true;
      complete = true;
      return res.end(JSON.stringify({data:{id:'test-document'}}));
    }
    if(req.url.endsWith('/mandate-session')&&req.method==='POST'){mandatePrepared++;return res.end(JSON.stringify({data:{setupUrl:'https://stor24.co.za/book/debit-order/synthetic-mandate-token'}}));}if(req.method==='POST'){prepared++;dispatch=false;return res.end(JSON.stringify({data:{prepared:true}}));}if(failed){res.statusCode=503;return res.end(JSON.stringify({error:{message:'Signing status unavailable'}}));}return res.end(JSON.stringify({data:{...context,completed:complete,paperAgreement:paperSaved,dispatchRequired:dispatch,signers:complete||dispatch?[]:context.signers}}));}
  res.setHeader('content-type','text/html');res.end(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>@font-face{font-family:Satoshi;src:url("/workspace-font.ttf");font-weight:300 900}:root{--font-satoshi:Satoshi}${css}body{margin:0;padding:16px}main{max-width:1400px;margin:auto}</style></head><body><main class="app-shell"><div id="root"></div></main><script type="module" src="/app.js"></script></body></html>`);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch();await mkdir('output/assisted-signing',{recursive:true});
try {
  for(const width of [1440,390,320]){
    const page=await browser.newPage({viewport:{width,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
    failed=false;complete=false;dispatch=false;paperSaved=false;
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await expect(page.getByRole('link',{name:'Open signing for Example customer'})).toBeVisible();
    await expect(page.getByRole('link',{name:'Open signing for Example customer'})).toHaveAttribute('rel','noopener noreferrer');
    await expect(page.getByRole('link',{name:'Review saved account'})).toHaveAttribute('href','/operations/accounts?accountId=account%20%2F1');
    await page.getByRole('button',{name:'Upload signed paper agreement'}).click();
    await expect(page.getByRole('heading',{name:'Upload signed agreement'})).toBeVisible();
    await expect(page.getByRole('link',{name:'Open signing for Example customer'})).toHaveCount(0);
    await page.goto(`http://127.0.0.1:${server.address().port}/?mode=paper`);
    await expect(page.getByRole('heading',{name:'Upload signed agreement'})).toBeVisible();
    await expect(page.getByText(/075/)).toBeVisible();
    const fileInput = page.getByLabel('Signed agreement PDF');
    const confirmation = page.getByRole('checkbox');
    const save = page.getByRole('button',{name:'Save signed agreement'});
    await expect(fileInput).toHaveAttribute('accept', /pdf/);
    await expect(page.getByText('Example customer: PENDING')).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Refresh signing status'})).toHaveCount(0);
    await expect(page.getByRole('link',{name:'Back to account'})).toHaveAttribute('href','/operations/accounts?accountId=account%20%2F1');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), `Paper form overflows at ${width}px`);
    const inputBox = await fileInput.boundingBox();
    const checkBox = await confirmation.boundingBox();
    const saveBox = await save.boundingBox();
    assert.ok(inputBox.y + inputBox.height < checkBox.y && checkBox.y + checkBox.height < saveBox.y, 'File, confirmation and save must stack vertically');
    await expect(save).toBeDisabled();
    await page.evaluate(()=>document.fonts.ready.then(()=>true));
    await page.screenshot({path:`output/assisted-signing/paper-${width}.png`,fullPage:true});
    await fileInput.setInputFiles({name:'signed-paper-agreement.pdf',mimeType:'application/pdf',buffer:scan});
    await expect(save).toBeDisabled();
    await confirmation.check();
    await expect(save).toBeEnabled();
    await page.getByRole('button',{name:'Return to electronic signing'}).click();
    await expect(page.getByRole('link',{name:'Open signing for Example customer'})).toBeVisible();
    assert.ok(await page.locator(".lease-signing-panel").evaluate(e => parseFloat(getComputedStyle(e).paddingLeft) >= 20));
    await page.screenshot({path:`output/assisted-signing/pending-${width}.png`,fullPage:true});
    failed=true;await page.getByRole('button',{name:'Refresh signing status'}).click();await expect(page.getByRole('alert')).toHaveText('Signing status unavailable');await expect(page.getByRole('link',{name:'Open signing for Example customer'})).toHaveCount(0);
    failed=false;dispatch=true;await page.getByRole('button',{name:'Refresh signing status'}).click();await expect(page.getByRole('button',{name:'Prepare signing for saved lease'})).toBeVisible();await page.getByRole('button',{name:'Prepare signing for saved lease'}).click();await expect(page.getByRole('link',{name:'Open signing for Example customer'})).toBeVisible();
    complete=true;await page.getByRole('button',{name:'Refresh signing status'}).click();await expect(page.getByRole('heading',{name:'Lease agreement signed'})).toBeVisible();await expect(page.getByRole('link',{name:'Continue to payment and account'})).toBeVisible();await expect(page.getByRole('link',{name:'Open signing for Example customer'})).toHaveCount(0);
    await expect(page.getByRole('heading',{name:'Complete the separate debit-order mandate'})).toBeVisible();
    await page.getByRole('button',{name:'Prepare customer mandate signing'}).click();
    await expect(page.getByRole('link',{name:'Open customer mandate on this device'})).toHaveAttribute('href','https://stor24.co.za/book/debit-order/synthetic-mandate-token');
    await expect(page.getByRole('button',{name:"Copy mandate link for customer's phone"})).toBeVisible();
    failed=true;await page.getByRole('button',{name:'Refresh signing status'}).click();
    await expect(page.getByRole('link',{name:'Open customer mandate on this device'})).toHaveCount(0);
    failed=false;context.paymentMethod='EFT';await page.getByRole('button',{name:'Refresh signing status'}).click();
    await expect(page.getByRole('heading',{name:'Complete the separate debit-order mandate'})).toHaveCount(0);context.paymentMethod='DEBIT_ORDER';
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`Overflow at ${width}`);assert.deepEqual(errors,[]);
    await page.screenshot({path:`output/assisted-signing/completed-${width}.png`,fullPage:true});
    complete = false;
    await page.goto(`http://127.0.0.1:${server.address().port}/?mode=paper`);
    await fileInput.setInputFiles({name:'signed-paper-agreement.pdf',mimeType:'application/pdf',buffer:scan});
    await confirmation.check();
    rejectPaper = true;
    await save.click();
    await expect(page.getByRole('alert')).toHaveText('The electronic link could not be confirmed closed.');
    await expect(save).toBeEnabled();
    const refreshed = page.waitForResponse(response => response.url().endsWith('/signing-session'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await refreshed;
    await expect(save).toBeEnabled();
    await expect(page.getByRole('alert')).toHaveText('The electronic link could not be confirmed closed.');
    rejectPaper = false;
    await save.click();
    await expect(page.getByRole('link',{name:'Download signed agreement'})).toBeVisible();
    await expect(page.getByRole('link',{name:'Continue to payment and account'})).toBeVisible();
    await page.close();
  }
  assert.equal(prepared,3);assert.equal(mandatePrepared,3);console.log('Paper upload layout, confirmation, error recovery, saved completion, assisted signing and separate mobile bank mandate passed at 1440/390/320. Responses are synthetic; no live lease or mandate was created.');
} finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
