import { randomUUID } from "node:crypto";
import { protectDlpResponse } from "@/lib/dlp-transfer-service";
import { fetchBlendSignArtifact, type BlendSignArtifact } from "@/lib/blendsign-client";
import { readPaperAgreement, signedStaffAgreement } from "@/lib/paper-agreement";
import { db } from "@/lib/db";
import { authErrorResponse, requirePermission } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

function isArtifact(value: string): value is BlendSignArtifact {
  return value === "signed" || value === "certificate";
}

export async function GET(_request: Request, context: { params: Promise<{ id: string; artifact: string }> }) {
  try {
    const requestId = `DOC-${randomUUID().slice(0, 8).toUpperCase()}`;
    const { id, artifact } = await context.params;
    if (!isArtifact(artifact)) return Response.json({ error: { code: "NOT_FOUND", message: "Document not found." } }, { status: 404 });
    const auth = await requirePermission("operations.view");
    const document = await db.document.findFirst({
      where: {
        id,
        OR: [
          { provider: "BLENDSIGN", externalId: { not: null } },
          ...(artifact === "signed" ? [{ provider: "PAPER", type: "LEASE_AGREEMENT" }] : []),
        ],
        status: "SIGNED",
        tenancy: {
          facility: { organisationId: auth.organisationId },
          ...(auth.allowedFacilityIds ? { facilityId: { in: auth.allowedFacilityIds } } : {}),
        },
      },
      include: { tenancy: true },
    });
    if (document?.provider === "PAPER" && signedStaffAgreement(document)) {
      const pdf = await readPaperAgreement(document.id, document.sha256);
      await db.auditEvent.create({ data: { organisationId: auth.organisationId, facilityId: document.tenancy.facilityId, actorId: auth.user.id, action: "document.signed.downloaded", entityType: "Document", entityId: document.id, requestId, after: { sha256: pdf.sha256 } } });
      return await protectDlpResponse(new Response(Buffer.from(pdf.bytes), { headers: {
        "content-type": "application/pdf", "content-disposition": 'attachment; filename="stor24-signed-agreement.pdf"',
        "content-security-policy": "sandbox; default-src 'none'",
      } }), { organisationId: auth.organisationId, facilityId: document.tenancy.facilityId, actorId: auth.user.id, resourceId: document.id });
    }
    if (!document?.externalId) return Response.json({ error: { code: "NOT_FOUND", message: "Completed document not found." } }, { status: 404 });
    const upstream = await fetchBlendSignArtifact(document.externalId, artifact);
    if (!upstream.ok) {
      const status = upstream.status === 409 ? 409 : upstream.status === 404 ? 404 : 502;
      return Response.json({ error: { code: "BLENDSIGN_DOCUMENT_UNAVAILABLE", message: status === 409 ? "The completed document is still being prepared." : "The completed document is currently unavailable." } }, { status });
    }
    const body = await upstream.arrayBuffer();
    await db.auditEvent.create({ data: { organisationId: auth.organisationId, facilityId: document.tenancy.facilityId, actorId: auth.user.id, action: `document.${artifact}.downloaded`, entityType: "Document", entityId: document.id, requestId } });
    return await protectDlpResponse(new Response(body, { headers: {
      "content-type": "application/pdf",
      "content-disposition": upstream.headers.get("content-disposition") ?? `attachment; filename="stor24-${artifact}.pdf"`,
      "cache-control": "private, no-store, max-age=0",
      "x-content-type-options": "nosniff",
      "x-request-id": requestId,
    } }), { organisationId: auth.organisationId, facilityId: document.tenancy.facilityId, actorId: auth.user.id, resourceId: document.id });
  } catch (error) {
    return authErrorResponse(error);
  }
}
