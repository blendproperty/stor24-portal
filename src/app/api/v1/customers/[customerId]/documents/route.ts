import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { authErrorResponse } from "@/lib/auth-guards";
import { db } from "@/lib/db";
import { protectDlpResponse } from "@/lib/dlp-transfer-service";
import { facilityWhere, requirePermissionScope } from "@/lib/scope";

const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

async function optionalScope(permission: string) {
  try { return await requirePermissionScope(permission); }
  catch (error) {
    if (error instanceof Error && error.message === "FORBIDDEN") return null;
    throw error;
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ customerId: string }> }) {
  try {
    const scope = await requirePermissionScope("operations.view");
    const { customerId } = await params;
    const downloadId = new URL(request.url).searchParams.get("download");
    const [billing, ledger] = await Promise.all([optionalScope("billing.view"), optionalScope("ledger.view")]);
    const agreements: Prisma.DocumentWhereInput = {
      type: "LEASE_AGREEMENT", status: "SIGNED", signedAt: { not: null },
      OR: [{ provider: "PAPER", sha256: { not: null }, pdf: { isNot: null } }, { provider: "BLENDSIGN", externalId: { not: null } }],
    };
    const financial: Prisma.DocumentWhereInput[] = [];
    if (billing) financial.push({ type: "INVOICE", tenancy: { facility: facilityWhere(billing) } });
    if (ledger) financial.push({ type: "STATEMENT", tenancy: { facility: facilityWhere(ledger) } });
    const billingDocuments: Prisma.DocumentWhereInput | null = financial.length ? {
      AND: [{ OR: financial }, { OR: [{ pdf: { isNot: null } }, { content: { not: null } }] }],
      status: { in: ["GENERATED", "SENT"] },
    } : null;
    const tenancy = { customerId, customer: { organisationId: scope.organisationId }, facility: facilityWhere(scope), account: { customerId } };

    if (downloadId !== null) {
      const document = billingDocuments && await db.document.findFirst({
        where: { id: downloadId, tenancy, ...billingDocuments },
        select: { id: true, type: true, externalId: true, content: true, sha256: true, pdf: { select: { bytes: true, sha256: true } }, tenancy: { select: { facilityId: true } } },
      });
      if (!document) return Response.json({ error: { message: "Document not found." } }, { status: 404, headers: privateHeaders });
      const content = document.pdf?.bytes ?? document.content;
      const checksum = document.pdf?.sha256 ?? document.sha256;
      if (!content || !checksum || createHash("sha256").update(content).digest("hex") !== checksum) {
        return Response.json({ error: { message: "The saved document could not be verified." } }, { status: 409, headers: privateHeaders });
      }
      const filename = (document.externalId || `stor24-${document.type.toLowerCase()}-${document.id}`).replace(/[^A-Za-z0-9._-]/g, "-");
      const response = new Response(typeof content === "string" ? content : Buffer.from(content), {
        headers: {
          ...privateHeaders,
          "Content-Type": document.pdf ? "application/pdf" : "text/html; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}.${document.pdf ? "pdf" : "html"}"`,
          "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:",
        },
      });
      const protectedResponse = await protectDlpResponse(response, {
        organisationId: scope.organisationId, facilityId: document.tenancy.facilityId, actorId: scope.userId, resourceId: document.id,
      });
      if (protectedResponse.ok) await db.auditEvent.create({
        data: { organisationId: scope.organisationId, facilityId: document.tenancy.facilityId, actorId: scope.userId,
          action: "document.billing.downloaded", entityType: "Document", entityId: document.id, after: { type: document.type, sha256: checksum } },
      });
      return protectedResponse;
    }

    const documents = await db.document.findMany({
      where: { tenancy, OR: billingDocuments ? [agreements, billingDocuments] : [agreements] },
      select: { id: true, type: true, externalId: true, status: true, createdAt: true, signedAt: true, pdf: { select: { documentId: true } },
        tenancy: { select: { facility: { select: { name: true } }, account: { select: { accountNumber: true } } } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return Response.json({ data: documents.map(document => ({
      id: document.id,
      type: document.type,
      reference: document.type === "LEASE_AGREEMENT" ? null : document.externalId,
      status: document.status,
      date: document.signedAt ?? document.createdAt,
      facility: document.tenancy.facility.name,
      account: document.tenancy.account.accountNumber,
      format: document.type === "LEASE_AGREEMENT" || document.pdf ? "PDF" : "HTML",
    })) }, { headers: privateHeaders });
  } catch (error) {
    return authErrorResponse(error);
  }
}
