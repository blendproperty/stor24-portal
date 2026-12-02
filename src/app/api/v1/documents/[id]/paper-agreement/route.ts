import { apiError } from "@/lib/api";
import { recordPaperAgreement } from "@/lib/leasing-service";
import { MAX_PAPER_AGREEMENT_BYTES, validatePaperAgreement } from "@/lib/paper-agreement";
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
    if (request.headers.get("content-type") !== "application/pdf" || request.headers.get("x-stor24-paper-confirmed") !== "true") {
      throw new Error("INVALID_PAPER_AGREEMENT");
    }
    const { id } = await params;
    const bytes = await boundedBody(new Response(request.body), MAX_PAPER_AGREEMENT_BYTES);
    await validatePaperAgreement(bytes);
    return Response.json({ data: await recordPaperAgreement(scope, id, bytes) }, { headers });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "MANDATE_RESPONSE_TOO_LARGE") return Response.json({ error: { message: "Use a PDF of 8 MB or less." } }, { status: 413, headers });
      if (["MANDATE_RESPONSE_INVALID", "INVALID_PAPER_AGREEMENT"].includes(error.message)) return Response.json({ error: { message: "Confirm the signatures and choose a readable, unlocked PDF scan with no forms or attachments." } }, { status: 422, headers });
      if (error.message === "PAPER_SIGNING_CLOSE_UNAVAILABLE") return Response.json({ error: { message: "The electronic signing link could not be confirmed closed. The scan has not been recorded. Refresh and retry or ask a manager to review this lease." } }, { status: 502, headers });
      if (error.message === "PAPER_ELECTRONIC_SIGNATURE_REVIEW") return Response.json({ error: { message: "BlendSign has a signature or needs review. Ask a manager to check the electronic agreement before replacing it with the paper copy." } }, { status: 409, headers });
      if (error.message === "CONFLICT") return Response.json({ error: { message: "This agreement cannot accept a new scan. Refresh and review the saved agreement." } }, { status: 409, headers });
    }
    return apiError(error);
  }
}
