import { createHash } from "node:crypto";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFString } from "pdf-lib";
import { leaseFields } from "./stor24-lease-fields";
import { db } from "@/lib/db";

export const MAX_PAPER_AGREEMENT_BYTES = 8 * 1024 * 1024;

const name = PDFName.of;

export class PaperError extends Error {
  constructor(readonly reason: string, readonly feedback: string) {
    super("INVALID_PAPER_AGREEMENT_" + reason);
  }
}

function unsupported(): never {
  throw new PaperError("FORM", "The form fields do not match the 12-page STOR24 lease. Use the current STOR24 template or scan the completed signed pages into one PDF.");
}

function annotations(): never {
  throw new PaperError("ANNOTATIONS", "The PDF contains extra comments, links or markups. Use the original STOR24 form or a clean scan that still shows every signature.");
}

// Some PDF editors leave Fields empty and keep the widgets on the pages.
// Match every widget by page, field name and type. Never trust the filename.
function validateWidgets(pdf: PDFDocument) {
  const form = pdf.catalog.lookup(name("AcroForm"), PDFDict);
  const fields = form.lookup(name("Fields"), PDFArray);
  if (pdf.getPageCount() !== leaseFields.length) unsupported();
  const allowed = new Set<PDFDict>();
  const roots = new Set<PDFDict>();
  for (const [i, page] of pdf.getPages().entries()) {
    const remaining = new Set(leaseFields[i]);
    const items = page.node.lookupMaybe(name("Annots"), PDFArray);
    for (const item of items?.asArray() ?? []) {
      const widget = pdf.context.lookup(item, PDFDict);
      if (widget.lookup(name("Subtype")) !== name("Widget")) annotations();
      const field = widget.lookupMaybe(name("Parent"), PDFDict) ?? widget;
      if (field !== widget) {
        const kids = field.lookup(name("Kids"), PDFArray);
        if (kids.size() !== 1 || kids.lookup(0) !== widget || widget.has(name("FT")) || widget.has(name("T"))) unsupported();
      }
      if (widget.has(name("Kids")) || field.has(name("Parent"))) unsupported();
      const title = field.lookup(name("T"));
      if (!(title instanceof PDFString || title instanceof PDFHexString)) unsupported();
      const label = title.decodeText();
      if (!remaining.delete(label)) unsupported();
      const checkbox = label.startsWith("Recurring payment by ");
      const flags = field.lookupMaybe(name("Ff"), PDFNumber)?.asNumber() ?? 0;
      if (field.lookup(name("FT")) !== name(checkbox ? "Btn" : "Tx") ||
          (flags & (checkbox ? 0x18000 : 0x103000)) !== 0) unsupported();
      allowed.add(widget);
      roots.add(field);
    }
    if (remaining.size) unsupported();
  }
  if (fields.size()) {
    for (const ref of fields.asArray()) if (!roots.delete(pdf.context.lookup(ref, PDFDict))) unsupported();
    if (roots.size) unsupported();
  }
  return allowed;
}

const active = new Set(["A", "AA", "JavaScript", "JS", "Launch", "RichMedia", "XFA", "SubmitForm", "ImportData", "URI", "RichMediaContent", "RichMediaSettings"]);
function inspectContent(pdf: PDFDocument) {
  const widgets = pdf.catalog.has(name("AcroForm")) ? validateWidgets(pdf) : new Set<PDFDict>();
  const pages = new Set<PDFDict>(pdf.getPages().map(page => page.node));
  const seen = new Set<unknown>();
  // Visit direct dictionaries too. Indirect references are enumerated separately.
  const pending: unknown[] = pdf.context.enumerateIndirectObjects().map(([, object]) => object);
  while (pending.length) {
    const object = pending.pop();
    if (seen.has(object)) continue;
    seen.add(object);
    if (object instanceof PDFArray) {
      for (const value of object.asArray()) pending.push(value);
      continue;
    }
    const dict = object instanceof PDFRawStream ? object.dict : object;
    if (!(dict instanceof PDFDict)) continue;
    if (dict.has(name("EmbeddedFiles")) || dict.has(name("EF")) || dict.lookup(name("Type")) === name("EmbeddedFile"))
      throw new PaperError("ATTACHMENT", "The PDF contains attachments. Save only the signed agreement pages in one PDF.");
    if (dict.lookup(name("Subtype")) === name("Widget") && !widgets.has(dict)) unsupported();
    for (const [key, value] of dict.entries()) {
      pending.push(value);
      if (key === name("AcroForm") && dict !== pdf.catalog) unsupported();
      if (key === name("Annots")) {
        const list = dict.lookup(key, PDFArray);
        if (list.size() && (!pages.has(dict) || !widgets.size)) annotations();
      }
      if (key === name("OpenAction") && dict === pdf.catalog && value instanceof PDFArray &&
          value.size() === 2 && value.get(1) === name("Fit") && pdf.getPages().some(p => p.ref === value.get(0))) continue;
      if (key === name("OpenAction") || active.has(key.decodeText()) ||
          (key === name("S") && ["JavaScript", "Launch", "SubmitForm", "ImportData", "GoToR", "URI"].some(action => dict.lookup(key) === name(action))))
        throw new PaperError("ACTIVE_CONTENT", "This PDF contains an unsupported action or script. Use a clean copy of the STOR24 template or scan the signed pages.");
    }
  }
}

export async function validatePaperAgreement(bytes: Buffer) {
  if (bytes.length > MAX_PAPER_AGREEMENT_BYTES) throw new PaperError("SIZE", "Use a PDF of 8 MB or less.");
  if (bytes.subarray(0, 5).toString() !== "%PDF-") throw new PaperError("FORMAT", "Choose a PDF file. Renaming an image or Word document does not convert it to PDF.");
  try {
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true, ignoreEncryption: true });
    if (pdf.isEncrypted) throw new PaperError("LOCKED", "The PDF is encrypted. Ask for an unlocked copy of the signed agreement.");
    if (pdf.getPageCount() < 1 || pdf.getPageCount() > 100) throw new PaperError("PAGES", "Choose one PDF with 1 to 100 pages. Include all signed pages.");
    inspectContent(pdf);
  } catch (error) {
    if (error instanceof PaperError) throw error;
    throw new PaperError("UNREADABLE", "The PDF could not be read. Open it to check the pages or request a fresh copy.");
  }
}

type StaffAgreement = { type: string; status: string; signedAt: Date | null; provider: string | null; externalId: string | null; sha256?: string | null };

export function signedStaffAgreement(document: StaffAgreement) {
  return document.type === "LEASE_AGREEMENT" && document.status === "SIGNED" && Boolean(document.signedAt &&
    (document.provider === "BLENDSIGN" && document.externalId || document.provider === "PAPER" && document.sha256));
}

export function verifyPaperAgreement<T extends { bytes: Uint8Array; sha256: string }>(pdf: T | null, sha256: string | null | undefined) {
  if (!pdf || !sha256 || pdf.sha256 !== sha256 || createHash("sha256").update(pdf.bytes).digest("hex") !== sha256) {
    throw new Error("MOVE_IN_DOCUMENT_REVIEW");
  }
  return pdf;
}

export async function readPaperAgreement(id: string, sha256: string | null | undefined) {
  return verifyPaperAgreement(await db.documentPdf.findUnique({ where: { documentId: id } }), sha256);
}
