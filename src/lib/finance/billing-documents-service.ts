/**
 * Orchestrates generating + emailing an invoice or statement for an
 * Account, and recording that it happened.
 *
 * Storage: reuses the existing `Document` model (currently used for signed
 * BlendSign lease documents) rather than a new table — every
 * signature-specific field on it (signerName, signingToken, initials,
 * clauseVersion, etc.) is nullable, `type` is a free-text String not an
 * enum, and it already has exactly what's needed here: `content` (the
 * rendered HTML), `sha256` (integrity/audit), `sentAt`. `storageKey` is
 * required by the schema; since this pass stores the document inline via
 * `content` rather than in blob storage, storageKey holds a synthetic
 * `inline:{sha256}` locator rather than a real object-storage key — worth
 * revisiting together with lease-document storage if a real blob store is
 * adopted later.
 *
 * Delivery tracking: reuses `CommunicationLog` with a unique document
 * claim before delivery and an idempotent result log afterwards.
 * `CommunicationLog.status` is the `DeliveryStatus` enum (PENDING /
 * PROCESSING / SUCCEEDED / FAILED / DEAD_LETTER) — a synchronous send that
 * succeeds is recorded as SUCCEEDED, not "SENT" (there is no such enum
 * value; `Document.status` is the separate free-text field that uses
 * "SENT").
 * The unique document key also claims the one automatic delivery attempt.
 * Existing confirmed deliveries return their saved result; uncertain/legacy
 * attempts require staff review rather than risking a duplicate email.
 *
 * Numbering: `INV-{year}-{sequence}` / `STMT-{year}-{sequence}` by counting
 * existing Document rows for the organisation this year. This is a
 * provisional scheme, not a decision — see claude/invoicing-statements-scope.md
 * §6 in the Stor24 project ("Invoice numbering") for the open question
 * (facility-scoped? aligned to a future MRI/MDA mapping?). Generation now
 * serializes count and document creation under the organisation row lock.
 * Historical numbering/deletion review and the final numbering policy
 * remain separate acceptance work; this does not renumber old documents.
 *
 * Netcash: this module never calls Netcash. `payNowUrl` is accepted purely
 * as an optional pass-through string for the renderer — the caller decides
 * whether to supply one, and per claude/invoicing-statements-scope.md §0 it
 * should stay undefined until Pay Now is unblocked for real customers.
 */
import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { emailProvider } from "@/lib/email";
import { getBillingDocumentCompanyDetails } from "@/lib/finance/billing-document-config";
import type { InvoiceLedgerLine } from "@/lib/finance/invoice-renderer";
import { invoiceBankingHash, renderInvoiceDocuments } from "@/lib/finance/invoice-pdf";
import { renderStatementHtml, type StatementLedgerLine } from "@/lib/finance/statement-renderer";
import { testPaymentReviewAccounts } from "@/lib/payments/test-payment-review";
import { buildAccountStatement, statementPeriod } from "@/lib/finance/account-statement";

type AccountBillingContext = {
  account: { id: string; accountNumber: string; balance: unknown; currency: string };
  customer: { id: string; email: string | null; firstName: string | null; lastName: string | null; companyName: string | null; taxNumber: string | null; billingAddress: unknown };
  tenancyId: string;
  facilityId: string;
  organisationId: string;
  facilityName: string;
  unitLabel: string | null;
};

function addressLines(billingAddress: unknown): string[] | undefined {
  if (!billingAddress || typeof billingAddress !== "object" || Array.isArray(billingAddress)) return undefined;
  const record = billingAddress as Record<string, unknown>;
  const lines = ["line1", "line2", "city", "province", "postalCode", "country"]
    .map((key) => record[key])
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0);
  return lines.length ? lines : undefined;
}

function customerDisplayName(customer: AccountBillingContext["customer"]): string {
  return customer.companyName?.trim() || [customer.firstName, customer.lastName].filter(Boolean).join(" ").trim() || "Customer";
}

async function getAccountBillingContext(accountId: string, organisationId: string): Promise<AccountBillingContext | null> {
  const account = await db.account.findFirst({
    where: { id: accountId, customer: { organisationId } },
    include: {
      customer: true,
      tenancy: {
        include: {
          facility: true,
          occupancies: { where: { status: { in: ["PENDING", "ACTIVE", "NOTICE_GIVEN"] } }, include: { unit: true }, orderBy: { startDate: "desc" }, take: 1 },
        },
      },
    },
  });
  if (!account?.tenancy) return null;
  const occupancy = account.tenancy.occupancies[0];
  return {
    account: { id: account.id, accountNumber: account.accountNumber, balance: account.balance, currency: account.currency },
    customer: account.customer,
    tenancyId: account.tenancy.id,
    facilityId: account.tenancy.facilityId,
    organisationId,
    facilityName: account.tenancy.facility.name,
    unitLabel: occupancy ? `Unit ${occupancy.unit.number}` : null,
  };
}

async function nextDocumentNumber(tx: Prisma.TransactionClient, organisationId: string, type: "INVOICE" | "STATEMENT", issuedAt: Date): Promise<string> {
  const yearStart = new Date(Date.UTC(issuedAt.getUTCFullYear(), 0, 1));
  const count = await tx.document.count({ where: { type, tenancy: { facility: { organisationId } }, createdAt: { gte: yearStart } } });
  const prefix = type === "INVOICE" ? "INV" : "STMT";
  return `${prefix}-${issuedAt.getUTCFullYear()}-${String(count + 1).padStart(5, "0")}`;
}

async function claimBillingDocument(input: { organisationId: string; tenancyId: string; type: "INVOICE" | "STATEMENT"; idempotencyKey: string; render: (number: string, issuedAt: Date) => string | ReturnType<typeof renderInvoiceDocuments> }) {
  try {
    return await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Organisation" WHERE "id" = ${input.organisationId} FOR UPDATE`;
      const existing = await tx.document.findFirst({ where: { idempotencyKey: input.idempotencyKey } });
      if (existing) return { document: existing, created: false, number: "", html: "" };
      const issuedAt = new Date();
      const number = await nextDocumentNumber(tx, input.organisationId, input.type, issuedAt);
      const rendered = await input.render(number, issuedAt);
      const html = typeof rendered === "string" ? rendered : rendered.content;
      const sha256 = typeof rendered === "string" ? createHash("sha256").update(html).digest("hex") : rendered.sha256;
      const attachment = typeof rendered === "string" ? undefined : rendered.attachment;
      const document = await tx.document.create({ data: { tenancyId: input.tenancyId, type: input.type, storageKey: `inline:${sha256}`, status: "GENERATED", content: html, sha256, pdf: attachment ? { create: attachment } : undefined, idempotencyKey: input.idempotencyKey, createdAt: issuedAt } });
      return { document, created: true, number, html, attachment };
    });
  } catch (error) {
    // A previous release may still be finishing a request during deployment.
    // Resolve its unique claim after our transaction has rolled back.
    if (isUniqueConflict(error)) {
      const existing = await db.document.findFirst({ where: { idempotencyKey: input.idempotencyKey } });
      if (existing) return { document: existing, created: false, number: "", html: "" };
    }
    throw error;
  }
}

type SendResult =
  | { ok: true; documentId: string; communicationLogId: string }
  | { ok: false; code: "ACCOUNT_NOT_FOUND" | "NO_LEDGER_ENTRIES" | "INVALID_INVOICE_ENTRIES" | "INVALID_STATEMENT_PERIOD" | "NO_CUSTOMER_EMAIL" | "CUSTOMER_EMAIL_CHANGED" | "INVOICE_BANKING_REVIEW" | "EMAIL_FAILED" | "DOCUMENT_DELIVERY_REVIEW_REQUIRED" | "TEST_PAYMENT_RECONCILIATION_REQUIRED"; message?: string };

function isUniqueConflict(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

async function existingDelivery(document: { id: string; idempotencyKey: string | null; status: string }): Promise<SendResult> {
  // The document's unique key is the delivery claim. Only its creator may send.
  // A previous provider call may have succeeded even if its response/log write
  // failed, so neither old nor overlapping requests may automatically retry.
  const log = document.idempotencyKey ? await db.communicationLog.findUnique({ where: { idempotencyKey: `${document.idempotencyKey}:EMAIL` } }) : null;
  if (document.status === "SENT" && log?.status === "SUCCEEDED") {
    return { ok: true, documentId: document.id, communicationLogId: log.id };
  }
  return { ok: false, code: "DOCUMENT_DELIVERY_REVIEW_REQUIRED" };
}

export async function sendInvoiceEmail(input: { accountId: string; organisationId: string; ledgerEntryIds: string[]; actorId: string; recipientEmail?: string; payNowUrl?: string }): Promise<SendResult> {
  const context = await getAccountBillingContext(input.accountId, input.organisationId);
  if (!context) return { ok: false, code: "ACCOUNT_NOT_FOUND" };
  if (!context.customer.email) return { ok: false, code: "NO_CUSTOMER_EMAIL" };

  const entries = await db.ledgerEntry.findMany({ where: { id: { in: input.ledgerEntryIds }, accountId: context.account.id }, orderBy: { effectiveAt: "asc" } });
  if (input.recipientEmail && input.recipientEmail.trim().toLowerCase() !== context.customer.email.trim().toLowerCase()) {
    return { ok: false, code: "CUSTOMER_EMAIL_CHANGED" };
  }
  if (!entries.length) return { ok: false, code: "NO_LEDGER_ENTRIES" };
  // An invoice describes charges, not payments/credits or a silently reduced selection.
  // Reject duplicate IDs too: they must not produce an alternative idempotency key
  // for the same invoice lines.
  if (new Set(input.ledgerEntryIds).size !== input.ledgerEntryIds.length ||
      entries.length !== input.ledgerEntryIds.length || entries.some(entry => entry.type !== "CHARGE")) {
    return { ok: false, code: "INVALID_INVOICE_ENTRIES" };
  }

  const company = await getBillingDocumentCompanyDetails(context.organisationId, context.facilityId);
  const lines: InvoiceLedgerLine[] = entries.map((entry) => ({ id: entry.id, description: entry.description, effectiveAt: entry.effectiveAt, amount: entry.amount.toString(), taxAmount: entry.taxAmount.toString() }));
  const idempotencyKey = `INVOICE:${context.account.id}:${[...input.ledgerEntryIds].sort().join("+")}`;
  const idempotencyKeyHash = createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 32);
  const documentKey = `doc-invoice-${idempotencyKeyHash}`;
  const existing = await db.document.findUnique({ where: { idempotencyKey: documentKey } });
  if (existing) return existingDelivery(existing);
  if (!invoiceBankingHash(company)) return { ok: false, code: "INVOICE_BANKING_REVIEW" };
  const { document, created, number: invoiceNumber, html, attachment } = await claimBillingDocument({ organisationId: context.organisationId, tenancyId: context.tenancyId, type: "INVOICE", idempotencyKey: documentKey, render: (invoiceNumber, issueDate) => renderInvoiceDocuments({
    invoiceNumber,
    issueDate,
    facilityName: context.facilityName,
    company,
    customerName: customerDisplayName(context.customer),
    customerTaxNumber: context.customer.taxNumber ?? undefined,
    billingAddressLines: addressLines(context.customer.billingAddress),
    unitLabel: context.unitLabel ?? undefined,
    accountNumber: context.account.accountNumber,
    currentBalance: String(context.account.balance),
    lines,
    payNowUrl: input.payNowUrl,
  }) });
  if (!created) return existingDelivery(document);

  const commsIdempotencyKey = `${document.idempotencyKey}:EMAIL`;
  try {
    if (!attachment || attachment.bankingSha256 !== invoiceBankingHash(await getBillingDocumentCompanyDetails(context.organisationId, context.facilityId))) throw new Error("INVOICE_BANKING_REVIEW");
    await emailProvider().send({ to: context.customer.email, dlp: { organisationId: context.organisationId, facilityId: context.facilityId, actorId: input.actorId, resourceId: document.id, approvedRecipient: context.customer.email }, subject: `Invoice ${invoiceNumber} from Stor24`, text: `Your invoice ${invoiceNumber} and the official banking details are in the attached PDF.`, html, pdfAttachment: { filename: `${invoiceNumber}.pdf`, bytes: attachment.bytes } });
    const log = await db.communicationLog.upsert({
      where: { idempotencyKey: commsIdempotencyKey },
      create: { organisationId: context.organisationId, facilityId: context.facilityId, customerId: context.customer.id, channel: "EMAIL", direction: "OUTBOUND", messageType: "INVOICE", recipientHash: createHash("sha256").update(context.customer.email).digest("hex"), status: "SUCCEEDED", idempotencyKey: commsIdempotencyKey, sentAt: new Date(), metadata: { documentId: document.id, invoiceNumber } },
      update: { status: "SUCCEEDED", sentAt: new Date() },
    });
    await db.document.update({ where: { id: document.id }, data: { sentAt: new Date(), status: "SENT" } });
    await db.auditEvent.create({ data: { organisationId: context.organisationId, facilityId: context.facilityId, actorId: input.actorId, action: "billing_document.invoice_sent", entityType: "Document", entityId: document.id, after: { invoiceNumber, accountId: context.account.id, ledgerEntryIds: input.ledgerEntryIds, communicationLogId: log.id } } });
    return { ok: true, documentId: document.id, communicationLogId: log.id };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.communicationLog.upsert({
      where: { idempotencyKey: commsIdempotencyKey },
      create: { organisationId: context.organisationId, facilityId: context.facilityId, customerId: context.customer.id, channel: "EMAIL", direction: "OUTBOUND", messageType: "INVOICE", recipientHash: createHash("sha256").update(context.customer.email).digest("hex"), status: "FAILED", idempotencyKey: commsIdempotencyKey, failureMessage: message.slice(0, 500), failedAt: new Date(), metadata: { documentId: document.id, invoiceNumber } },
      update: { status: "FAILED", failureMessage: message.slice(0, 500), failedAt: new Date() },
    });
    return { ok: false, code: message === "INVOICE_BANKING_REVIEW" ? "INVOICE_BANKING_REVIEW" : "EMAIL_FAILED", message };
  }
}

export async function sendStatementEmail(input: { accountId: string; organisationId: string; from?: Date; to: Date; actorId: string; payNowUrl?: string }): Promise<SendResult> {
  const context = await getAccountBillingContext(input.accountId, input.organisationId);
  if (!context) return { ok: false, code: "ACCOUNT_NOT_FOUND" };
  if ((await testPaymentReviewAccounts([context.account.id])).has(context.account.id)) return { ok: false, code: "TEST_PAYMENT_RECONCILIATION_REQUIRED", message: "Historical sandbox entries must be reconciled before a financial statement can be issued." };
  if (!context.customer.email) return { ok: false, code: "NO_CUSTOMER_EMAIL" };

  // Default range start: since the last statement sent for this tenancy, or
  // the tenancy's start date if none exists yet -- per
  // claude/invoicing-statements-scope.md §2.
  let from = input.from;
  if (!from) {
    const lastStatement = await db.document.findFirst({ where: { tenancyId: context.tenancyId, type: "STATEMENT" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    const tenancy = await db.tenancy.findUnique({ where: { id: context.tenancyId }, select: { startDate: true } });
    from = lastStatement?.createdAt ?? tenancy?.startDate ?? input.to;
  }

  let period: ReturnType<typeof statementPeriod>;
  let fromDay: string, toDay: string;
  let periodKey: string;
  try {
    // Retain existing document identity: this correction must not resend an
    // already generated historical statement under a new date-derived key.
    periodKey = `${from.toISOString().slice(0, 10)}:${input.to.toISOString().slice(0, 10)}`;
    const localDay = (date: Date) => date.toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });
    fromDay = localDay(from); toDay = localDay(input.to);
    period = statementPeriod(fromDay, toDay);
  } catch { return { ok: false, code: "INVALID_STATEMENT_PERIOD" }; }
  from = period.start;
  const through = new Date(period.endExclusive.getTime() - 1);
  const entries = await db.ledgerEntry.findMany({ where: { accountId: context.account.id }, orderBy: [{ effectiveAt: "asc" }, { id: "asc" }] });
  const statement = buildAccountStatement(entries.map(entry => ({ ...entry, amount: entry.amount.toString() })), from, period.endExclusive);
  const openingBalance = Number(statement.openingBalance), closingBalance = Number(statement.closingBalance);

  const company = await getBillingDocumentCompanyDetails(context.organisationId, context.facilityId, db, false);
  const lines: StatementLedgerLine[] = statement.rows.map(row => ({ id: row.id, type: row.type as StatementLedgerLine["type"], description: row.description, effectiveAt: new Date(row.date), amount: Math.abs(Number(row.debit) - Number(row.credit)), signedAmount: Number(row.debit) - Number(row.credit) }));
  const idempotencyKey = `STATEMENT:${context.account.id}:${periodKey}`;
  const idempotencyKeyHash = createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 32);
  const { document, created, number: statementNumber, html } = await claimBillingDocument({ organisationId: context.organisationId, tenancyId: context.tenancyId, type: "STATEMENT", idempotencyKey: `doc-statement-${idempotencyKeyHash}`, render: (statementNumber, issueDate) => renderStatementHtml({
    statementNumber,
    issueDate,
    periodFrom: from,
    periodTo: through,
    facilityName: context.facilityName,
    company,
    customerName: customerDisplayName(context.customer),
    billingAddressLines: addressLines(context.customer.billingAddress),
    accountNumber: context.account.accountNumber,
    openingBalance,
    lines,
    closingBalance,
    payNowUrl: input.payNowUrl,
  }) });
  if (!created) return existingDelivery(document);

  const commsIdempotencyKey = `${document.idempotencyKey}:EMAIL`;
  try {
    await emailProvider().send({ to: context.customer.email, dlp: { organisationId: context.organisationId, facilityId: context.facilityId, actorId: input.actorId, resourceId: document.id, approvedRecipient: context.customer.email }, subject: `Your Stor24 statement (${statementNumber})`, text: `Statement ${statementNumber} for the period ${fromDay} to ${toDay}. Closing balance: R${closingBalance.toFixed(2)}.`, html });
    const log = await db.communicationLog.upsert({
      where: { idempotencyKey: commsIdempotencyKey },
      create: { organisationId: context.organisationId, facilityId: context.facilityId, customerId: context.customer.id, channel: "EMAIL", direction: "OUTBOUND", messageType: "STATEMENT", recipientHash: createHash("sha256").update(context.customer.email).digest("hex"), status: "SUCCEEDED", idempotencyKey: commsIdempotencyKey, sentAt: new Date(), metadata: { documentId: document.id, statementNumber } },
      update: { status: "SUCCEEDED", sentAt: new Date() },
    });
    await db.document.update({ where: { id: document.id }, data: { sentAt: new Date(), status: "SENT" } });
    await db.auditEvent.create({ data: { organisationId: context.organisationId, facilityId: context.facilityId, actorId: input.actorId, action: "billing_document.statement_sent", entityType: "Document", entityId: document.id, after: { statementNumber, accountId: context.account.id, from: from.toISOString(), to: through.toISOString(), communicationLogId: log.id } } });
    return { ok: true, documentId: document.id, communicationLogId: log.id };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.communicationLog.upsert({
      where: { idempotencyKey: commsIdempotencyKey },
      create: { organisationId: context.organisationId, facilityId: context.facilityId, customerId: context.customer.id, channel: "EMAIL", direction: "OUTBOUND", messageType: "STATEMENT", recipientHash: createHash("sha256").update(context.customer.email).digest("hex"), status: "FAILED", idempotencyKey: commsIdempotencyKey, failureMessage: message.slice(0, 500), failedAt: new Date(), metadata: { documentId: document.id, statementNumber } },
      update: { status: "FAILED", failureMessage: message.slice(0, 500), failedAt: new Date() },
    });
    return { ok: false, code: "EMAIL_FAILED", message };
  }
}
