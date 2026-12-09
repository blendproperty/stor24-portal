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
    const openAction = PDFName.of("OpenAction");
    for (const [, object] of pdf.context.enumerateIndirectObjects()) {
      const dict = object instanceof PDFRawStream ? object.dict : object;
      if (dict instanceof PDFDict) {
        for (const key of dict.keys()) {
          if (!blocked.has(key.decodeText())) continue;
          if (dict !== pdf.catalog || key !== openAction) throw new Error();
          // Some scanners set a page-fit destination when the PDF opens.
          const destination = dict.get(key);
          if (!(destination instanceof PDFArray) || destination.size() !== 2 ||
              destination.get(1) !== PDFName.of("Fit") ||
              !pdf.getPages().some(page => page.ref === destination.get(0))) throw new Error();
        }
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

export function verifyPaperAgreement<T extends { bytes: Uint8Array; sha256: string }>(pdf: T | null, sha256: string | null | undefined) {
  if (!pdf || !sha256 || pdf.sha256 !== sha256 || createHash("sha256").update(pdf.bytes).digest("hex") !== sha256) {
    throw new Error("MOVE_IN_DOCUMENT_REVIEW");
  }
  return pdf;
}

export async function readPaperAgreement(id: string, sha256: string | null | undefined) {
  return verifyPaperAgreement(await db.documentPdf.findUnique({ where: { documentId: id } }), sha256);
}
