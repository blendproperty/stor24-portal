/**
 * Uses the facility's ready Default store and banking profiles. A missing or
 * incomplete banking profile permits invoice preparation but blocks delivery.
 */
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";

export type BillingDocumentCompanyDetails = {
  companyName?: string;
  registrationNumber?: string;
  vatNumber?: string;
  addressLines?: string[];
  banking?: {
    bankName?: string;
    accountName?: string;
    accountNumber?: string;
    branchCode?: string;
    swift?: string;
  };
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const lines = value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
  return lines.length ? lines : undefined;
}

export async function getBillingDocumentCompanyDetails(organisationId: string, facilityId: string | null, client: Prisma.TransactionClient = db, forInvoice = true): Promise<BillingDocumentCompanyDetails> {
  const [storeInfo, banking] = await Promise.all([
    client.configurationProfile.findFirst({ where: { organisationId, facilityId, domain: "STORE_INFORMATION", name: "Default", status: "READY" }, select: { config: true } }),
    client.configurationProfile.findFirst({ where: { organisationId, facilityId, domain: "BANKING_ACCOUNTING", name: "Default", status: "READY" }, select: { config: true } }),
  ]);
  const store = asRecord(storeInfo?.config);
  const bank = asRecord(banking?.config);
  const issuer = asRecord(bank.issuer);
  const companyName = asString(issuer.companyName);
  const registrationNumber = asString(issuer.registrationNumber);
  const addressLines = asStringArray(issuer.addressLines);
  const verifiedIssuer = forInvoice && companyName && registrationNumber && addressLines;
  const bankDetails = asRecord(verifiedIssuer || !forInvoice ? bank.banking ?? bank : undefined);

  return {
    companyName: verifiedIssuer ? companyName : forInvoice ? undefined : asString(store.companyName) ?? asString(store.legalName) ?? asString(store.dbaName) ?? asString(store.name),
    registrationNumber: verifiedIssuer ? registrationNumber : forInvoice ? undefined : asString(store.registrationNumber),
    vatNumber: verifiedIssuer ? asString(issuer.vatNumber) : forInvoice ? undefined : asString(store.vatNumber) ?? asString(store.taxNumber),
    addressLines: verifiedIssuer ? addressLines : forInvoice ? undefined : asStringArray(store.addressLines) ?? asStringArray(store.address) ?? [store.address1, store.address2, store.city, store.postalCode].map(asString).filter((line): line is string => Boolean(line)),
    banking: {
      bankName: asString(bankDetails.bankName),
      accountName: asString(bankDetails.accountName),
      accountNumber: asString(bankDetails.accountNumber),
      branchCode: asString(bankDetails.branchCode),
      swift: asString(bankDetails.swift),
    },
  };
}
