import { publicStorageTerms } from "@/lib/public-storage-terms";
import { publicApiAuthorized } from "@/lib/public-booking-contract";
import { renderSignedLeasePdf } from "@/lib/public-lease-pdf";

export async function GET(request: Request) {
  if (!publicApiAuthorized(request)) return Response.json({ error: { message: "Request rejected." } }, { status: 401 });
  const terms = publicStorageTerms();
  const bytes = await renderSignedLeasePdf({ unsigned: true, content: terms.text, reference: terms.version, paymentMethod: "", signerName: "", signedAt: new Date("2026-11-02T00:00:00Z"), sha256: "" });
  return new Response(Buffer.from(bytes), { headers: { "content-type": "application/pdf", "content-disposition": 'attachment; filename="stor24-customer-terms.pdf"', "cache-control": "no-store" } });
}
