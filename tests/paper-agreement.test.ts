import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import { signedStaffAgreement, validatePaperAgreement } from "../src/lib/paper-agreement";

test("paper agreement accepts a static scan PDF and rejects non-PDF and active forms", async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  page.drawText("Synthetic scanned agreement");
  await validatePaperAgreement(Buffer.from(await pdf.save()));
  await assert.rejects(validatePaperAgreement(Buffer.from("%PDF-fake")), /INVALID_PAPER_AGREEMENT/);
  pdf.getForm().createTextField("active-field").addToPage(page);
  await assert.rejects(validatePaperAgreement(Buffer.from(await pdf.save())), /INVALID_PAPER_AGREEMENT/);
});

test("staff agreement evidence recognises paper scans without a provider envelope", () => {
  const paper = { type: "LEASE_AGREEMENT", provider: "PAPER", status: "SIGNED", signedAt: new Date(), sha256: "hash", externalId: null };
  assert.equal(signedStaffAgreement(paper), true);
  assert.equal(signedStaffAgreement({ ...paper, sha256: null }), false);
  assert.equal(signedStaffAgreement({ ...paper, status: "PENDING" }), false);
  assert.equal(signedStaffAgreement({ ...paper, provider: "BLENDSIGN", externalId: "envelope", sha256: null }), true);
});
