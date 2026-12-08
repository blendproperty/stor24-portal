import { BRAND, documentShellHtml, escapeHtml, formatZar } from "@/lib/finance/billing-document-brand";
import type { BillingDocumentCompanyDetails } from "@/lib/finance/billing-document-config";

export type InvoiceLedgerLine = {
  id: string;
  description: string;
  effectiveAt: Date;
  amount: number | string;
  taxAmount: number | string;
};

export type InvoiceRenderInput = {
  invoiceNumber: string;
  issueDate: Date;
  serviceDate?: string;
  facilityName: string;
  company: BillingDocumentCompanyDetails;
  customerName: string;
  customerTaxNumber?: string;
  billingAddressLines?: string[];
  unitLabel?: string;
  accountNumber: string;
  currentBalance: number | string;
  futureChargeExcluded?: boolean;
  lines: InvoiceLedgerLine[];
  payNowUrl?: string;
};

export function formatInvoiceDate(date: Date) {
  return date.toLocaleDateString("en-ZA", { timeZone: "Africa/Johannesburg", year: "numeric", month: "long", day: "numeric" });
}

export const bankingFraudNotice = "These are STOR24's official banking details for this facility. If you receive different details by email, WhatsApp, SMS or phone, pause before paying. Start a new email to the STOR24 address you already use and wait for written confirmation. Never use the contact details in the message asking you to change where you pay.";

export function invoiceTotals(input: InvoiceRenderInput) {
  const subtotal = input.lines.reduce((sum, line) => sum + Number(line.amount) - Number(line.taxAmount), 0);
  const vatTotal = input.lines.reduce((sum, line) => sum + Number(line.taxAmount), 0);
  const grandTotal = input.lines.reduce((sum, line) => sum + Number(line.amount), 0);

  return { subtotal, vatTotal, grandTotal };
}

export function invoiceBankingDetails(input: InvoiceRenderInput) {
  const banking = input.company.banking;
  if (!banking?.bankName || !banking.accountName || !banking.accountNumber || !banking.branchCode) return [];
  return [
    `Bank: ${banking.bankName}`,
    `Account holder: ${banking.accountName}`,
    `Account number: ${banking.accountNumber}`,
    `Branch code: ${banking.branchCode}`,
    ...(banking.swift ? [`SWIFT: ${banking.swift}`] : []),
  ];
}

export function renderInvoiceHtml(input: InvoiceRenderInput): string {
  const { subtotal, vatTotal, grandTotal } = invoiceTotals(input);
  const rows = input.lines.map((line) => `
    <tr>
      <td style="padding:10px 0;border-bottom:1px solid ${BRAND.line};font-size:14px;color:${BRAND.ink};">${escapeHtml(line.description)}</td>
      <td style="padding:10px 0;border-bottom:1px solid ${BRAND.line};font-size:13px;color:${BRAND.mutedSoft};white-space:nowrap;">${escapeHtml(formatInvoiceDate(line.effectiveAt))}</td>
      <td style="padding:10px 0;border-bottom:1px solid ${BRAND.line};font-size:14px;color:${BRAND.ink};text-align:right;white-space:nowrap;">${formatZar(line.amount)}</td>
    </tr>`).join("");

  const payNowBlock = input.payNowUrl
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:22px 0 4px;"><tr><td align="center">
        <a href="${escapeHtml(input.payNowUrl)}" target="_top" style="display:inline-block;background:${BRAND.accent};color:#ffffff;font-weight:800;font-size:15px;padding:14px 28px;border-radius:12px;text-decoration:none;">Pay now</a>
      </td></tr></table>`
    : "";

  const bankingLines = invoiceBankingDetails(input);

  const bodyHtml = `
    <div style="margin-bottom:12px;color:${BRAND.accent};font-size:11px;line-height:1.4;font-weight:800;letter-spacing:2px;text-transform:uppercase;">Invoice</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin-bottom:18px;">
      <tr>
        <td style="font-size:13px;color:${BRAND.muted};line-height:1.6;vertical-align:top;">
          ${escapeHtml(input.customerName)}<br>
          ${(input.billingAddressLines ?? []).map((line) => escapeHtml(line)).join("<br>")}
          ${input.customerTaxNumber ? `<br>VAT no: ${escapeHtml(input.customerTaxNumber)}` : ""}
        </td>
        <td style="font-size:13px;color:${BRAND.muted};line-height:1.6;text-align:right;vertical-align:top;">
          Invoice #: <strong style="color:${BRAND.ink};">${escapeHtml(input.invoiceNumber)}</strong><br>
          Issue date: ${escapeHtml(formatInvoiceDate(input.issueDate))}<br>
          ${input.serviceDate ? `Service date: ${escapeHtml(formatInvoiceDate(new Date(input.serviceDate)))}<br>` : ""}
          Facility: ${escapeHtml(input.facilityName)}<br>
          Account: ${escapeHtml(input.accountNumber)}
          ${input.unitLabel ? `<br>Unit: ${escapeHtml(input.unitLabel)}` : ""}
        </td>
      </tr>
    </table>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;">
      <thead><tr>
        <td style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:${BRAND.mutedSoft};padding-bottom:6px;border-bottom:2px solid ${BRAND.ink};">Description</td>
        <td style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:${BRAND.mutedSoft};padding-bottom:6px;border-bottom:2px solid ${BRAND.ink};">Date</td>
        <td style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:${BRAND.mutedSoft};padding-bottom:6px;border-bottom:2px solid ${BRAND.ink};text-align:right;">Amount</td>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin-top:14px;">
      <tr><td style="text-align:right;padding:3px 0;font-size:13px;color:${BRAND.muted};">Subtotal</td><td style="text-align:right;padding:3px 0;font-size:13px;color:${BRAND.ink};width:120px;">${formatZar(subtotal)}</td></tr>
      <tr><td style="text-align:right;padding:3px 0;font-size:13px;color:${BRAND.muted};">VAT</td><td style="text-align:right;padding:3px 0;font-size:13px;color:${BRAND.ink};">${formatZar(vatTotal)}</td></tr>
      <tr><td style="text-align:right;padding:8px 0 0;font-size:16px;font-weight:900;color:${BRAND.ink};border-top:1px solid ${BRAND.line};">${input.futureChargeExcluded ? "Invoice total" : "Total due"}</td><td style="text-align:right;padding:8px 0 0;font-size:16px;font-weight:900;color:${BRAND.ink};border-top:1px solid ${BRAND.line};">${formatZar(grandTotal)}</td></tr>
    </table>
    <p style="margin:16px 0 0;font-size:12px;color:${BRAND.mutedSoft};">${input.futureChargeExcluded ? "Current account balance (excluding this future invoice)" : "Current account balance (including this invoice)"}: <strong style="color:${BRAND.ink};">${formatZar(input.currentBalance)}</strong></p>
    ${payNowBlock}
    ${bankingLines.length ? `<div style="margin-top:18px;padding:14px 16px;background:${BRAND.bg};border-radius:12px;font-size:12px;color:${BRAND.muted};line-height:1.7;"><strong style="color:${BRAND.ink};">Official banking details</strong><br>${bankingLines.map(escapeHtml).join("<br>")}<br>${escapeHtml(`EFT reference: ${input.accountNumber}`)}<br><br><strong>Payment fraud prevention</strong><br>${escapeHtml(bankingFraudNotice)}</div>` : ""}
    ${input.company.companyName || input.company.registrationNumber || input.company.vatNumber ? `<p style="margin:16px 0 0;font-size:11px;color:${BRAND.mutedSoft};">${input.company.companyName ? escapeHtml(input.company.companyName) + " " : ""}${input.company.registrationNumber ? `Reg no: ${escapeHtml(input.company.registrationNumber)} ` : ""}${input.company.vatNumber ? `VAT no: ${escapeHtml(input.company.vatNumber)}` : ""}${input.company.addressLines?.length ? `<br>${input.company.addressLines.map(escapeHtml).join(", ")}` : ""}</p>` : ""}
  `;

  return documentShellHtml({
    title: `Invoice ${input.invoiceNumber}`,
    preheader: `Invoice ${input.invoiceNumber} — ${formatZar(grandTotal)} due.`,
    bodyHtml,
  });
}
