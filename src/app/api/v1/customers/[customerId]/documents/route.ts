import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { authErrorResponse } from "@/lib/auth-guards";
import { db } from "@/lib/db";
import { remoteHikCentralPhotoPolicy } from "@/lib/hikcentral-face-capture";
import { photoControlSnapshot } from "@/lib/facial-photo-control";
import { protectDlpResponse } from "@/lib/dlp-transfer-service";
import { facilityWhere, requirePermissionScope } from "@/lib/scope";
import { invitedTenancy } from "@/lib/tenant-welcome-source";
import { tenantInvitationWhatsAppBlock } from "@/lib/tenant-invitation-whatsapp";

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
    const [invoiceScope, photoScope, whatsappScope] = await Promise.all([
      billing ? optionalScope("billing.documents.send") : null,
      optionalScope("access.manage"),
      billing ? optionalScope("operations.manage") : null,
    ]);
    const [invoiceAccounts, photoCustomer, photoControl, welcomeTenancy] = await Promise.all([
      invoiceScope && billing ? db.tenancy.findMany({
        where: { ...tenancy, AND: [{ facility: facilityWhere(invoiceScope) }, { facility: facilityWhere(billing) }],
          status: { in: ["DRAFT", "ACTIVE", "NOTICE_GIVEN"] }, customer: { organisationId: scope.organisationId, email: { not: null } },
          documents: { some: agreements, none: { type: "INVOICE" } } },
        select: { facility: { select: { name: true } }, account: { select: {
          id: true, accountNumber: true, balance: true,
          ledgerEntries: { where: { OR: [
            { type: "CHARGE", description: "Move-in charge" },
            { reversalOfId: { not: null } },
          ] }, select: { id: true, type: true, amount: true, taxAmount: true, reversalOfId: true } },
        } } },
      }) : [],
      photoScope ? db.customer.findFirst({
        where: { id: customerId, organisationId: scope.organisationId, type: "INDIVIDUAL", email: { not: null } },
        select: { hikCentralFaceCapture: { select: { status: true, version: true } },
          integrationIdentityLink: { select: { status: true, hikCentralPersonId: true } },
          tenancies: { where: { ...tenancy, AND: [{ facility: facilityWhere(photoScope) }],
            status: { in: ["ACTIVE", "NOTICE_GIVEN"] }, occupancies: { some: { status: { in: ["ACTIVE", "NOTICE_GIVEN"] } } } },
            select: { facility: { select: { id: true, name: true } } } } },
      }) : null,
      photoScope ? photoControlSnapshot(scope.organisationId, scope.userId) : null,
      invoiceScope ? db.tenancy.findFirst({
        where: { ...invitedTenancy, ...tenancy, AND: [{ facility: facilityWhere(invoiceScope) }],
          customer: { organisationId: scope.organisationId, email: { not: null } } },
        select: { account: { select: { id: true } }, facilityId: true, customer: { select: { phone: true, communicationConsent: true } } },
        orderBy: { id: "asc" },
      }) : null,
    ]);
    const moveInInvoices = invoiceAccounts.flatMap(({ account, facility }) => {
      const charges = account.ledgerEntries.filter(entry => entry.type === "CHARGE" && entry.amount.gt(0) &&
        !account.ledgerEntries.some(other => other.reversalOfId === entry.id));
      return charges.length ? [{ accountId: account.id, account: account.accountNumber, facility: facility.name,
        balance: account.balance.toFixed(2), lines: charges.map(charge => ({ id: charge.id, amount: charge.amount.toFixed(2), tax: charge.taxAmount.toFixed(2) })) }] : [];
    });
    const existingPhoto = photoCustomer?.hikCentralFaceCapture;
    const identity = photoCustomer?.integrationIdentityLink;
    const photoAvailable = photoControl?.enabled && photoCustomer &&
      !["DUPLICATE_SUSPECTED", "SUPERSEDED"].includes(identity?.status ?? "") &&
      (!identity?.hikCentralPersonId || identity.status === "ACTIVE") &&
      (!existingPhoto || ["EXPIRED", "REJECTED", "WITHDRAWN", "PROVIDER_ACCEPTED", "PROVIDER_REMOVED"].includes(existingPhoto.status));
    const photoStores = photoAvailable ? [...new Map(photoCustomer.tenancies
      .filter(({ facility }) => remoteHikCentralPhotoPolicy(scope.organisationId, facility.id))
      .map(({ facility }) => [facility.id, { ...facility, version: existingPhoto?.version ?? 0 }])).values()] : [];

    const canInviteByWhatsApp = welcomeTenancy && whatsappScope &&
      (whatsappScope.unrestrictedFacilities || whatsappScope.facilityIds.includes(welcomeTenancy.facilityId));
    const welcomeWhatsApp = canInviteByWhatsApp && welcomeTenancy.customer ? {
      phone: welcomeTenancy.customer.phone,
      blockedReason: tenantInvitationWhatsAppBlock(welcomeTenancy.customer.phone, welcomeTenancy.customer.communicationConsent),
    } : null;

    return Response.json({ moveInInvoices, photoStores, welcomeAccountId: welcomeTenancy?.account?.id ?? null, welcomeWhatsApp, data: documents.map(document => ({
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
