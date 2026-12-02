import { createHash } from "node:crypto";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { db } from "@/lib/db";

export const MAX_PAPER_AGREEMENT_BYTES = 8 * 1024 * 1024;

export async function validatePaperAgreement(bytes: Buffer) {
  if (bytes.subarray(0, 5).toString() !== "%PDF-") throw new Error("INVALID_PAPER_AGREEMENT");
  try {
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
    if (pdf.getPageCount() < 1 || pdf.getPageCount() > 100) throw new Error();
    const blocked = new Set(["AA", "OpenAction", "AcroForm", "EmbeddedFiles", "JavaScript", "JS", "Launch", "RichMedia", "XFA"]);
    for (const [, object] of pdf.context.enumerateIndirectObjects()) {
      const dict = object instanceof PDFRawStream ? object.dict : object;
      if (dict instanceof PDFDict && dict.keys().some(key => blocked.has(key.decodeText()))) throw new Error();
      if (dict instanceof PDFDict) {
        const annots = dict.lookup(PDFName.of("Annots"));
        if (annots && (!(annots instanceof PDFArray) || annots.size() > 0)) throw new Error();
        if (dict.get(PDFName.of("Type")) === PDFName.of("EmbeddedFile")) throw new Error();
      }
    }
  } catch { throw new Error("INVALID_PAPER_AGREEMENT"); }
}

type StaffAgreement = { type: string; status: string; signedAt: Date | null; provider: string | null; externalId: string | null; sha256?: string | null };

export function signedStaffAgreement(document: StaffAgreement) {
  return document.type === "LEASE_AGREEMENT" && document.status === "SIGNED" && Boolean(document.signedAt &&
    (document.provider === "BLENDSIGN" && document.externalId || document.provider === "PAPER" && document.sha256));
}

export async function readPaperAgreement(id: string, sha256: string | null | undefined) {
  const pdf = await db.documentPdf.findUnique({ where: { documentId: id } });
  if (!pdf || !sha256 || pdf.sha256 !== sha256 || createHash("sha256").update(pdf.bytes).digest("hex") !== sha256) {
    throw new Error("MOVE_IN_DOCUMENT_REVIEW");
  }
  return pdf;
}
