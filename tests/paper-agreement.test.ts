import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument, PDFName } from "pdf-lib";
import { signedStaffAgreement, validatePaperAgreement } from "../src/lib/paper-agreement";

test("paper agreement accepts a static scan PDF and rejects non-PDF and active forms", async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  page.drawText("Synthetic scanned agreement");
  await validatePaperAgreement(Buffer.from(await pdf.save()));
  await assert.rejects(validatePaperAgreement(Buffer.from("%PDF-fake")), /INVALID_PAPER_AGREEMENT/);
  pdf.catalog.set(PDFName.of("OpenAction"), pdf.context.obj([page.ref, "Fit"]));
  await validatePaperAgreement(Buffer.from(await pdf.save()));
  pdf.getForm().createTextField("active-field").addToPage(page);
  await assert.rejects(validatePaperAgreement(Buffer.from(await pdf.save())), /INVALID_PAPER_AGREEMENT/);
});

test("paper agreement still rejects opening actions and embedded content", async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  const openAction = PDFName.of("OpenAction");
  pdf.catalog.set(openAction, pdf.context.obj({ S: "GoTo", D: [page.ref, "Fit"] }));
  await assert.rejects(validatePaperAgreement(Buffer.from(await pdf.save())), /INVALID_PAPER_AGREEMENT/);
  pdf.catalog.set(openAction, pdf.context.obj([pdf.catalog.Pages(), "Fit"]));
  await assert.rejects(validatePaperAgreement(Buffer.from(await pdf.save())), /INVALID_PAPER_AGREEMENT/);
  pdf.catalog.set(openAction, pdf.context.obj([page.ref, "Fit"]));
  await pdf.attach(new Uint8Array([0]), "fixture.txt");
  await assert.rejects(validatePaperAgreement(Buffer.from(await pdf.save())), /INVALID_PAPER_AGREEMENT/);

  const scripted = await PDFDocument.create();
  const scriptedPage = scripted.addPage();
  scripted.catalog.set(openAction, scripted.context.obj([scriptedPage.ref, "Fit"]));
  scripted.addJavaScript("fixture", "");
  await assert.rejects(validatePaperAgreement(Buffer.from(await scripted.save())), /INVALID_PAPER_AGREEMENT/);
});

test("staff agreement evidence recognises paper scans without a provider envelope", () => {
  const paper = { type: "LEASE_AGREEMENT", provider: "PAPER", status: "SIGNED", signedAt: new Date(), sha256: "hash", externalId: null };
  assert.equal(signedStaffAgreement(paper), true);
  assert.equal(signedStaffAgreement({ ...paper, sha256: null }), false);
  assert.equal(signedStaffAgreement({ ...paper, status: "PENDING" }), false);
  assert.equal(signedStaffAgreement({ ...paper, provider: "BLENDSIGN", externalId: "envelope", sha256: null }), true);
});
