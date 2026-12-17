import { apiError } from "@/lib/api";
import { recordPaperAgreement } from "@/lib/leasing-service";
import { MAX_PAPER_AGREEMENT_BYTES, PaperError, validatePaperAgreement } from "@/lib/paper-agreement";
import { rateLimit, sameOrigin } from "@/lib/request-security";
import { requirePermissionScope } from "@/lib/scope";
import { boundedBody } from "@/lib/payments/netcash-mandate";

const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!sameOrigin(request)) throw new Error("FORBIDDEN");
    const scope = await requirePermissionScope("move_in.create");
    if (await rateLimit(`paper-agreement:${scope.organisationId}:${scope.userId}`, 15, 60_000)) {
      return Response.json({ error: { message: "Wait a minute before uploading another scan." } }, { status: 429, headers });
    }
    if (request.headers.get("x-stor24-paper-confirmed") !== "true") {
      return Response.json({ error: { code: "CONFIRMATION_REQUIRED", message: "Check the customer, unit and signatures, then tick the confirmation box." } }, { status: 422, headers });
    }
    if (request.headers.get("content-type") !== "application/pdf") {
      return Response.json({ error: { code: "PDF_REQUIRED", message: "Choose a PDF of the signed agreement." } }, { status: 422, headers });
    }
    const { id } = await params;
    const bytes = await boundedBody(new Response(request.body), MAX_PAPER_AGREEMENT_BYTES);
    await validatePaperAgreement(bytes);
    return Response.json({ data: await recordPaperAgreement(scope, id, bytes) }, { headers });
  } catch (error) {
    if (error instanceof PaperError) return Response.json({ error: { code: error.message, message: error.feedback } }, { status: 422, headers });
    if (error instanceof Error) {
      if (error.message === "MANDATE_RESPONSE_TOO_LARGE") return Response.json({ error: { message: "Use a PDF of 8 MB or less." } }, { status: 413, headers });
      if (error.message === "MANDATE_RESPONSE_INVALID") return Response.json({ error: { message: "No file arrived. Select the PDF again and check your connection." } }, { status: 422, headers });
      if (error.message === "PAPER_SIGNING_CLOSE_UNAVAILABLE") return Response.json({ error: { message: "The electronic signing link could not be confirmed closed. The PDF has not been recorded. Refresh and retry or ask a manager to review this lease." } }, { status: 502, headers });
      if (error.message === "PAPER_ELECTRONIC_SIGNATURE_REVIEW") return Response.json({ error: { message: "BlendSign has a signature or needs review. Ask a manager to check the electronic agreement before replacing it with the paper copy." } }, { status: 409, headers });
      if (error.message === "CONFLICT") return Response.json({ error: { message: "This agreement cannot accept a new PDF. Refresh and review the saved agreement." } }, { status: 409, headers });
    }
    return apiError(error);
  }
}
