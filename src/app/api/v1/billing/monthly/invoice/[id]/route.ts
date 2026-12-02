import { createHash } from "node:crypto";
import { protectDlpResponse } from "@/lib/dlp-transfer-service";
import { db } from "@/lib/db";
import { requirePermissionScope } from "@/lib/scope";
import { authErrorResponse } from "@/lib/auth-guards";
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const scope = await requirePermissionScope("billing.view");
    const { id } = await context.params;
    const document = await db.document.findFirst({ where: { id, type: "INVOICE", OR: [{ idempotencyKey: { startsWith: "monthly-invoice:" } }, { idempotencyKey: { startsWith: "multi-month-invoice:" } }], tenancy: { customer: { organisationId: scope.organisationId }, facility: { organisationId: scope.organisationId }, ...(scope.unrestrictedFacilities ? {} : { facilityId: { in: scope.facilityIds } }) } } });
    if (document && new URL(request.url).searchParams.get("format") === "pdf") {
      const pdf = await db.documentPdf.findUnique({ where: { documentId: document.id } });
      if (!pdf || createHash("sha256").update(pdf.bytes).digest("hex") !== pdf.sha256) return new Response("A PDF is unavailable for this saved invoice.", { status: 404 });
      const filename = (document.externalId ?? "stor24-invoice").replace(/[^A-Za-z0-9._-]/g, "-");
      return await protectDlpResponse(new Response(Buffer.from(pdf.bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${filename}.pdf"`, "Content-Security-Policy": "sandbox; default-src 'none'" } }), { organisationId: scope.organisationId, actorId: scope.userId, resourceId: id });
    }
    if (!document?.content) return new Response("Not found", { status: 404 });
    return await protectDlpResponse(new Response(document.content, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data: https:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'", "X-Content-Type-Options": "nosniff" } }), { organisationId: scope.organisationId, actorId: scope.userId, resourceId: id });
  } catch (error) { return authErrorResponse(error); }
}
