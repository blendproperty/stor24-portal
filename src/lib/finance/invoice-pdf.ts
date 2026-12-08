import { createHash } from "node:crypto";
import type { BillingDocumentCompanyDetails } from "./billing-document-config";
import { bankingFraudNotice, formatInvoiceDate, invoiceBankingDetails, invoiceTotals, renderInvoiceHtml, type InvoiceRenderInput } from "./invoice-renderer";
import { renderTenantDocumentPdf } from "./tenant-document-pdf";

export function invoiceBankingHash(company: BillingDocumentCompanyDetails) {
  const bank = company.banking;
  if (!bank?.bankName || !bank.accountName || !bank.accountNumber || !bank.branchCode) return null;
  return createHash("sha256").update(JSON.stringify([bank.bankName, bank.accountName, bank.accountNumber, bank.branchCode, bank.swift ?? "", company.companyName, company.registrationNumber, company.vatNumber, company.addressLines])).digest("hex");
}

export function renderInvoicePdf(input: InvoiceRenderInput, reviewCopy = false) {
  const { subtotal, vatTotal, grandTotal } = invoiceTotals(input);
  const money = (amount: number | string) => `R ${Number(amount).toFixed(2)}`;
  const banking = invoiceBankingDetails(input);
  const issuer = [input.company.companyName, ...(input.company.addressLines ?? []), input.company.registrationNumber && `Registration No. ${input.company.registrationNumber}`, input.company.vatNumber && `VAT No. ${input.company.vatNumber}`].filter(Boolean).join(" | ");
  const customer = [...(input.billingAddressLines ?? []), input.customerTaxNumber && `VAT No. ${input.customerTaxNumber}`].filter(Boolean).join(" | ");
  return renderTenantDocumentPdf({
    title: "Invoice",
    reviewCopy,
    reference: `${input.invoiceNumber} | Issued ${formatInvoiceDate(input.issueDate)}`,
    customerName: input.customerName,
    subtitle: `${input.facilityName} | Account ${input.accountNumber}${input.unitLabel ? ` | ${input.unitLabel}` : ""}`,
    columns: ["Description", "Date", "Amount (ZAR)"],
    rows: [
      ...input.lines.map(line => [line.description, formatInvoiceDate(line.effectiveAt), money(line.amount)]),
      ["Subtotal", "", money(subtotal)], ["VAT", "", money(vatTotal)], ["Invoice total", "", money(grandTotal)],
    ],
    notes: [
      ...(input.serviceDate ? [`Service date: ${formatInvoiceDate(new Date(input.serviceDate))}`] : []),
      `Current account balance (${input.futureChargeExcluded ? "excluding this future invoice" : "including this invoice"})  ${money(input.currentBalance)}`,
      ...(issuer ? [`Issued by ${issuer}`] : []),
      ...(customer ? [`Bill to ${customer}`] : []),
      ...(!banking.length ? ["EFT details are pending finance verification. Contact STOR24 before making payment."] : []),
    ],
    payment: banking.length ? { details: [...banking, `EFT payment reference: ${input.accountNumber}`], notice: bankingFraudNotice } : undefined,
  });
}

export async function renderInvoiceDocuments(input: InvoiceRenderInput) {
  const html = renderInvoiceHtml(input);
  const bytes = new Uint8Array(await renderInvoicePdf(input));
  return {
    content: html,
    sha256: createHash("sha256").update(html).digest("hex"),
    attachment: { bytes, sha256: createHash("sha256").update(bytes).digest("hex"), bankingSha256: invoiceBankingHash(input.company) },
  };
}
