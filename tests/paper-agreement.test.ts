import { leaseFields } from "../src/lib/stor24-lease-fields";
import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument, PDFName, PDFArray, PDFDict, PDFString } from "pdf-lib";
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

async function fixture() {
  const pdf = await PDFDocument.create();
  const refs = [];
  for (const fields of leaseFields) {
    const page = pdf.addPage();
    for (const title of fields) {
      const widget = pdf.context.obj({ Type: "Annot", Subtype: "Widget", T: PDFString.of(title),
        FT: title.startsWith("Recurring") ? "Btn" : "Tx", Rect: [0, 0, 10, 10] });
      const ref = pdf.context.register(widget);
      page.node.addAnnot(ref);
      refs.push(ref);
    }
  }
  pdf.catalog.set(PDFName.of("AcroForm"), pdf.context.obj({ Fields: refs }));
  return pdf;
}

test("STOR24 widgets work with a populated or empty Fields list and preserve bytes", async () => {
  const pdf = await fixture();
  const fields = pdf.catalog.lookup(PDFName.of("AcroForm"), PDFDict).lookup(PDFName.of("Fields"), PDFArray);
  assert.equal(fields.size(), 48);
  for (const count of [48, 0]) {
    while (fields.size() > count) fields.remove(0);
    const bytes = Buffer.from(await pdf.save());
    const original = Buffer.from(bytes);
    await validatePaperAgreement(bytes);
    assert.deepEqual(bytes, original);
  }
});

test("reject changed templates, actions nested in widgets, extra annotations and attachments", async () => {
  for (const [key, value, reason] of [
    ["T", PDFString.of("Unknown"), /FORM/], ["FT", PDFName.of("Sig"), /FORM/],
    ["Subtype", PDFName.of("Link"), /ANNOTATIONS/], ["AA", PDFName.of("Launch"), /ACTIVE_CONTENT/],
  ] as const) {
    const pdf = await fixture();
    pdf.getPage(0).node.Annots()!.lookup(0, PDFDict).set(PDFName.of(key), value);
    await assert.rejects(validatePaperAgreement(Buffer.from(await pdf.save())), reason);
  }
  const pdf = await fixture();
  pdf.catalog.set(PDFName.of("Names"), pdf.context.obj({ JavaScript: {} }));
  await assert.rejects(validatePaperAgreement(Buffer.from(await pdf.save())), /ACTIVE_CONTENT/);
  const attached = await fixture();
  await attached.attach(new Uint8Array([1]), "fixture.txt");
  await assert.rejects(validatePaperAgreement(Buffer.from(await attached.save())), /ATTACHMENT/);
});

test("bad input and excessive file sizes get distinct reasons", async () => {
  await assert.rejects(validatePaperAgreement(Buffer.from("not a PDF")), /FORMAT/);
  await assert.rejects(validatePaperAgreement(Buffer.alloc(8 * 1024 * 1024 + 1)), /SIZE/);
  await assert.rejects(validatePaperAgreement(Buffer.from("%PDF-bad")), /UNREADABLE/);
});
