import {retainBillingPlanVersion,readBillingPlanVersions} from "./billing-plan-history";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { retryBillingSerialization } from "@/lib/billing-transaction-retry";
import { Prisma } from "@/generated/prisma/client";
import type { RequestScope } from "@/lib/scope";
import { billingPlanSchema, calculateMonthlyBill, currentBillingPeriod, nextBillingPeriod, periodDates, validateInvoiceServiceDate, type BillingPlan } from "./monthly-billing-policy";
import { scheduledInvoiceDate } from "@/lib/invoice-schedule";
import { southAfricaDateKey } from "@/lib/south-africa-time";
import { isTestPayment } from "./payments/payment-evidence";
import { renderInvoiceDocuments } from "./finance/invoice-pdf";
import { getBillingDocumentCompanyDetails } from "./finance/billing-document-config";
import { scheduledBillingGroupHash } from "./scheduled-billing-group";

import { buildAccountStatement } from "./finance/account-statement";
import { rentRatesForBilling } from './rent-review-service';

const DOMAIN = "MONTHLY_BILLING";
type Client = Prisma.TransactionClient;
function accountWhere(scope: RequestScope, accountId?: string): Prisma.AccountWhereInput {
  return { ...(accountId ? { id: accountId } : {}), customer: { organisationId: scope.organisationId }, tenancy: { facility: { organisationId: scope.organisationId }, ...(scope.unrestrictedFacilities ? {} : { facilityId: { in: scope.facilityIds } }) } };
}
export async function monthlyBillingAccounts(scope: RequestScope) {
  return db.account.findMany({ where: accountWhere(scope), select: { id: true, accountNumber: true, customer: { select: { email: true, companyName: true, firstName: true, lastName: true } }, tenancy: { select: { facilityId: true, status: true, facility: { select: { name: true } } } } }, orderBy: { accountNumber: "asc" } });
}
async function context(client: Client, scope: RequestScope, accountId: string) {
  const account = await client.account.findFirst({ where: accountWhere(scope, accountId), include: { customer: true, tenancy: { include: { facility: true, occupancies: { include: { unit: true }, orderBy: { id: "asc" } }, insuranceEnrollment: true } } } });
  if (!account?.tenancy || account.tenancy.customerId !== account.customerId) throw new Error("BILLING_ACCOUNT_NOT_FOUND");
  const profile = await client.configurationProfile.findFirst({ where: { organisationId: scope.organisationId, facilityId: account.tenancy.facilityId, domain: DOMAIN, name: accountId } });
  return { account, tenancy: account.tenancy, profile };
}
export async function getMonthlyBillingPlan(scope: RequestScope, accountId: string) {
  const { profile } = await context(db, scope, accountId);
  return profile?.status === "READY" ? billingPlanSchema.parse(profile.config) : null;
}
export async function monthlyBillingInvoices(scope: RequestScope, accountId: string) {
  const { tenancy } = await context(db, scope, accountId);
  return db.document.findMany({ where: { tenancyId: tenancy.id, type: "INVOICE", OR: [{ idempotencyKey: { startsWith: "monthly-invoice:" } }, { idempotencyKey: { startsWith: "multi-month-invoice:" } }] }, select: { id: true, externalId: true, createdAt: true, pdf: { select: { documentId: true } } }, orderBy: { createdAt: "desc" }, take: 60 })
    .then(rows => rows.map(({ pdf, ...invoice }) => ({ ...invoice, pdfAvailable: Boolean(pdf) })));
}
export async function saveMonthlyBillingPlan(scope: RequestScope, accountId: string, value: unknown) {
  const plan = billingPlanSchema.parse(value);
  return retryBillingSerialization(() => db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id" = ${accountId} FOR UPDATE`;
    const { tenancy, profile } = await context(tx, scope, accountId);
    const history=await retainBillingPlanVersion(tx,{organisationId:scope.organisationId,facilityId:tenancy.facilityId,accountId,actorId:scope.userId,plan,previousPlan:profile?.config,previousReady:profile?.status==="READY",previousUpdatedAt:profile?.updatedAt??null});
    if(!history.changed&&profile?.status==="READY")return profile.config as unknown as BillingPlan;
    const result = await tx.configurationProfile.upsert({ where: { organisationId_facilityId_domain_name: { organisationId: scope.organisationId, facilityId: tenancy.facilityId, domain: DOMAIN, name: accountId } }, create: { organisationId: scope.organisationId, facilityId: tenancy.facilityId, domain: DOMAIN, name: accountId, status: "READY", config: plan }, update: { config: plan, status: "READY" } });
    await tx.auditEvent.create({ data: { organisationId: scope.organisationId, facilityId: tenancy.facilityId, actorId: scope.userId, action: "billing.plan_approved", entityType: "Account", entityId: accountId, before: profile?.config ?? Prisma.JsonNull, after: plan } });
    return result.config as unknown as BillingPlan;
  },{isolationLevel:"Serializable",timeout:20000}));
}
export async function monthlyBillingHistory(scope:RequestScope,accountId:string,before?:number){
 return db.$transaction(async tx=>{const {tenancy}=await context(tx,scope,accountId);return readBillingPlanVersions(tx,scope.organisationId,tenancy.facilityId,accountId,before)},{isolationLevel:"RepeatableRead",timeout:20000});
}
async function preview(client: Client, scope: RequestScope, accountId: string, period: string, futureLimit?: string, serviceDate?: string) {
  validateInvoiceServiceDate(period, serviceDate);
  const dates = periodDates(period);
  if (period > currentBillingPeriod() && !(futureLimit && period <= futureLimit)) throw new Error("BILLING_FUTURE_PERIOD");
  const { account, tenancy, profile } = await context(client, scope, accountId);
  if (!profile || profile.status !== "READY") throw new Error("BILLING_PLAN_REQUIRED");
  if (!["ACTIVE", "NOTICE_GIVEN"].includes(tenancy.status)) throw new Error("BILLING_TENANCY_NOT_ACTIVE");
  if (account.currency !== "ZAR") throw new Error("BILLING_CURRENCY_UNSUPPORTED");
  const plan = billingPlanSchema.parse(profile.config);
  const entries = await client.ledgerEntry.findMany({ where: { accountId }, orderBy: { id: "asc" } });
  if (await client.scheduledBillingCharge.findFirst({ where: { accountId, externalRef: `RENT-${period}` }, select: { id: true } })) throw new Error("BILLING_ALREADY_POSTED");
  if (entries.some(entry => entry.externalRef === `RENT-${period}`)) throw new Error("BILLING_ALREADY_POSTED");
  // An existing initial charge/manual adjustment cannot silently be charged again.
  const end = new Date(`${dates.end}T23:59:59.999+02:00`);
  if (entries.some(entry => ["CHARGE", "CREDIT", "REVERSAL", "WRITE_OFF"].includes(entry.type) && entry.effectiveAt >= dates.effectiveAt && entry.effectiveAt <= end)) throw new Error("BILLING_EXISTING_CHARGES_REVIEW");
  const payments = await client.payment.findMany({ where: { accountId }, orderBy: { id: "asc" } });
  const tests = payments.filter(isTestPayment);
  if (entries.some(entry => entry.type === "PAYMENT" && tests.some(payment => entry.externalRef === payment.idempotencyKey || (entry.metadata as { paymentId?: string } | null)?.paymentId === payment.id))) throw new Error("BILLING_TEST_PAYMENT_REVIEW");
  // Re-run inside the posting transaction as well as the read-only preview.
  // Never carry an unexplained stored balance into a new invoice.
  let ledgerBalance: string;
  try {
    ledgerBalance = buildAccountStatement(entries.map(entry => ({ ...entry, amount: entry.amount.toString() })), new Date(0), new Date("9999-01-01")).closingBalance;
  } catch {
    throw new Error("BILLING_RECONCILIATION_REQUIRED");
  }
  if (!account.balance.equals(ledgerBalance) || entries.some(entry => entry.effectiveAt > new Date())) throw new Error("BILLING_RECONCILIATION_REQUIRED");
  const rates = await rentRatesForBilling(client, scope.organisationId, tenancy.facilityId, tenancy.occupancies, period);
  const result = calculateMonthlyBill(period, plan, tenancy.occupancies.filter(o => !["PENDING", "CANCELLED"].includes(o.status)).map(o => ({ id: o.id, number: o.unit.number, monthlyRate: rates.get(o.id)!, startDate: o.startDate, endDate: o.endDate })), tenancy.insuranceEnrollment ? { ...tenancy.insuranceEnrollment, monthlyPremium: tenancy.insuranceEnrollment.monthlyPremium === null ? null : Number(tenancy.insuranceEnrollment.monthlyPremium) } : null);
  const fingerprint = createHash("sha256").update(JSON.stringify({ account, profile, entries, payments, result, serviceDate })).digest("hex");
  return { ...result, fingerprint, serviceDate, accountNumber: account.accountNumber, accountId, customerName: account.customer.companyName || [account.customer.firstName, account.customer.lastName].filter(Boolean).join(" ") || "Customer", facilityName: tenancy.facility.name, tenancyId: tenancy.id, facilityId: tenancy.facilityId, balance: account.balance.toString(), approvalReference: plan.approvalReference };
}
export async function previewMonthlyBilling(scope: RequestScope, accountId: string, period: string, serviceDate?: string) { return preview(db, scope, accountId, period, undefined, serviceDate); }
// Read-only preparation only: future posting remains blocked in postMonthlyBilling.
export async function previewNextMonthForReview(scope: RequestScope, accountId: string) {
  return db.$transaction(async tx => {
    const { tenancy, profile } = await context(tx, scope, accountId);
    if (tenancy.status === "NOTICE_GIVEN") throw new Error("BILLING_NOTICE_POLICY_REVIEW");
    const handover = await tx.auditEvent.findFirst({ where: { organisationId: scope.organisationId, facilityId: tenancy.facilityId, entityType: "Tenancy", entityId: tenancy.id, action: "tenancy.key_handover_confirmed" }, select: { id: true } });
    if (!handover) throw new Error("BILLING_HANDOVER_REVIEW");
    const period = nextBillingPeriod();
    if (profile?.status === "READY") { const discount = billingPlanSchema.parse(profile.config).discount; if (discount && period >= discount.startsPeriod && period <= discount.endsPeriod) throw new Error("BILLING_DISCOUNT_POLICY_REVIEW"); }
    const bill = await preview(tx, scope, accountId, period, nextBillingPeriod());
    return { ...bill, period };
  }, { isolationLevel: "RepeatableRead", timeout: 20000 });
}
export async function postMonthlyBilling(scope: RequestScope, accountId: string, period: string, fingerprint: string, actorId: string | null = scope.userId, serviceDate?: string) {
  return postBilling(scope, accountId, period, fingerprint, actorId, false, serviceDate);
}
const DRAFT_DOMAIN = "NEXT_MONTH_INVOICE_DRAFT";
export async function prepareScheduledNextBilling(scope: RequestScope, accountId: string, period: string, fingerprint: string, now = new Date()) {
  if (process.env.NEXT_MONTH_INVOICING_ENABLED !== "true" || period !== nextBillingPeriod(now)) throw new Error("BILLING_SCHEDULE_DISABLED");
  return retryBillingSerialization(() => db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id" = ${accountId} FOR UPDATE`;
    const { account, tenancy, profile } = await context(tx, scope, accountId);
    await tx.$queryRaw`SELECT "id" FROM "Facility" WHERE "id" = ${tenancy.facilityId} FOR UPDATE`;
    if (southAfricaDateKey(now) !== await scheduledInvoiceDate(tx, scope.organisationId, tenancy.facilityId, now)) throw new Error("BILLING_SCHEDULE_NOT_DUE");
    await assertDraftEligibility(tx, scope, account, tenancy, profile, period);
    const bill = await preview(tx, scope, accountId, period, nextBillingPeriod());
    if (bill.fingerprint !== fingerprint) throw new Error("BILLING_PREVIEW_CHANGED");
    const name = `${accountId}:${period}`;
    const existing = await tx.configurationProfile.findFirst({where:{organisationId:scope.organisationId,facilityId:tenancy.facilityId,domain:DRAFT_DOMAIN,name}});
    if (existing && (existing.status !== "READY" || billingPeriodSchemaForDraft(existing.config).fingerprint === fingerprint)) throw new Error("BILLING_DRAFT_EXISTS");
    if (existing) await tx.configurationProfile.update({where:{id:existing.id},data:{config:{period,fingerprint}}});
    else await tx.configurationProfile.create({data:{organisationId:scope.organisationId,facilityId:tenancy.facilityId,domain:DRAFT_DOMAIN,name,status:"READY",config:{period,fingerprint}}});
    await tx.auditEvent.create({data:{organisationId:scope.organisationId,facilityId:tenancy.facilityId,actorId:null,action:"billing.draft_prepared",entityType:"Account",entityId:accountId,after:{period,fingerprint}}});
    return {period,fingerprint};
  }, {isolationLevel:"Serializable",timeout:20000}));
}
async function assertDraftEligibility(tx: Client, scope: RequestScope, account: {customerId:string}, tenancy: {id:string;facilityId:string;status:string}, profile: {status:string;config:Prisma.JsonValue}|null, period: string) {
  if (tenancy.status !== "ACTIVE") throw new Error("BILLING_NOTICE_POLICY_REVIEW");
  if (!await tx.auditEvent.findFirst({where:{organisationId:scope.organisationId,facilityId:tenancy.facilityId,entityType:"Tenancy",entityId:tenancy.id,action:"tenancy.key_handover_confirmed"},select:{id:true}})) throw new Error("BILLING_HANDOVER_REVIEW");
  const discount=profile?.status === "READY" ? billingPlanSchema.parse(profile.config).discount : null;
  if (discount && period >= discount.startsPeriod && period <= discount.endsPeriod) throw new Error("BILLING_DISCOUNT_POLICY_REVIEW");
  const related=await tx.account.count({where:{customerId:account.customerId,tenancy:{facilityId:tenancy.facilityId,status:{in:["ACTIVE","NOTICE_GIVEN"]}}}});
  if (related !== 1) throw new Error("BILLING_COMBINED_REVIEW");
}
export async function readScheduledInvoiceDraft(scope: RequestScope, accountId: string) {
  const {tenancy}=await context(db,scope,accountId),period=nextBillingPeriod();
  const draft=await db.configurationProfile.findFirst({where:{organisationId:scope.organisationId,facilityId:tenancy.facilityId,domain:DRAFT_DOMAIN,name:`${accountId}:${period}`,status:"READY"}});
  if (!draft) return null;
  const parsed=billingPeriodSchemaForDraft(draft.config);
  const current=await previewNextMonthForReview(scope,accountId);
  if (parsed.period !== period || parsed.fingerprint !== current.fingerprint) throw new Error("BILLING_PREVIEW_CHANGED");
  return current;
}
function billingPeriodSchemaForDraft(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof (value as {period?:unknown}).period !== "string" || typeof (value as {fingerprint?:unknown}).fingerprint !== "string") throw new Error("BILLING_DRAFT_REVIEW");
  return value as {period:string;fingerprint:string};
}
export async function approveScheduledInvoiceDraft(scope: RequestScope, accountId: string, period: string, fingerprint: string) {
  if (period !== nextBillingPeriod()) throw new Error("BILLING_DRAFT_REVIEW");
  return postBilling(scope,accountId,period,fingerprint,scope.userId,true);
}

// Isolated test entry only; the customer-facing approval path remains held.
export async function approveScheduledInvoiceDraftInIsolatedTest(scope: RequestScope, accountId: string, period: string, fingerprint: string) {
  if (process.env.NODE_ENV !== "test" || process.env.MERCHANDISE_DB_TEST !== "isolated-ci" || !process.env.DATABASE_URL || new URL(process.env.DATABASE_URL).hostname !== "localhost") throw new Error("BILLING_ISOLATED_TEST_ONLY");
  if (period !== nextBillingPeriod() || periodDates(period).effectiveAt <= new Date()) throw new Error("BILLING_DRAFT_REVIEW");
  return retryBillingSerialization(() => db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id" = ${accountId} FOR UPDATE`;
    const { account, tenancy, profile } = await context(tx, scope, accountId);
    await tx.$queryRaw`SELECT "id" FROM "Facility" WHERE "id" = ${tenancy.facilityId} FOR UPDATE`;
    const draft = await tx.configurationProfile.findFirst({ where: { organisationId: scope.organisationId, facilityId: tenancy.facilityId, domain: DRAFT_DOMAIN, name: `${accountId}:${period}` } });
    if (!draft || billingPeriodSchemaForDraft(draft.config).fingerprint !== fingerprint) throw new Error("BILLING_DRAFT_REVIEW");
    if (draft.status === "STAGED") {
      const staged = await tx.scheduledBillingCharge.findUnique({ where: { accountId_externalRef: { accountId, externalRef: `RENT-${period}` } }, include: { invoice: true } });
      if (!staged?.invoice || staged.invoice.tenancyId !== tenancy.id || staged.invoice.idempotencyKey !== `monthly-invoice:${accountId}:${period}`) throw new Error("BILLING_DRAFT_REVIEW");
      const lines = await tx.scheduledBillingCharge.findMany({ where: { invoiceId: staged.invoice.id } });
      if (!staged.groupHash || lines.length !== staged.groupSize || lines.some(line => line.groupHash !== staged.groupHash || line.groupSize !== staged.groupSize) || scheduledBillingGroupHash(lines) !== staged.groupHash) throw new Error("BILLING_DRAFT_REVIEW");
      const total = lines.reduce((sum, line) => line.lineType === "CREDIT" ? sum.sub(line.amount) : sum.add(line.amount), new Prisma.Decimal(0));
      return { documentId: staged.invoice.id, invoiceNumber: staged.invoice.externalId, total: total.toNumber(), alreadyStaged: true };
    }
    if (draft.status !== "READY") throw new Error("BILLING_DRAFT_REVIEW");
    await assertDraftEligibility(tx, scope, account, tenancy, profile, period);
    const bill = await preview(tx, scope, accountId, period, nextBillingPeriod());
    if (bill.fingerprint !== fingerprint) throw new Error("BILLING_PREVIEW_CHANGED");
    const positiveLines = bill.lines.filter(line => line.amount > 0);
    if (!positiveLines.length || bill.lines[0].type !== "CHARGE" || bill.lines[0].amount <= 0) throw new Error("BILLING_STAGING_REVIEW");
    const invoiceNumber = `INV-${period.replace("-", "")}-${bill.accountNumber}`;
    const company = await getBillingDocumentCompanyDetails(scope.organisationId, tenancy.facilityId, tx);
    const invoice = await renderInvoiceDocuments({ invoiceNumber, issueDate: new Date(), facilityName: bill.facilityName, company, customerName: bill.customerName, accountNumber: bill.accountNumber, currentBalance: account.balance.toString(), futureChargeExcluded: true, lines: positiveLines.map(line => ({ id: line.key, description: line.description, effectiveAt: periodDates(period).effectiveAt, amount: line.type === "CREDIT" ? -line.amount : line.amount, taxAmount: line.type === "CREDIT" ? -line.taxAmount : line.taxAmount })) });
    const document = await tx.document.create({ data: { tenancyId: tenancy.id, type: "INVOICE", status: "GENERATED", storageKey: `inline:${invoice.sha256}`, content: invoice.content, sha256: invoice.sha256, pdf: { create: invoice.attachment }, externalId: invoiceNumber, idempotencyKey: `monthly-invoice:${accountId}:${period}` } });
    const lines = positiveLines.map((line, index) => ({ accountId, organisationId: scope.organisationId, facilityId: tenancy.facilityId, invoiceId: document.id, externalRef: index === 0 ? `RENT-${period}` : `BILL-${period}-${line.key}`, description: line.description, lineType: line.type, amount: new Prisma.Decimal(line.amount), taxAmount: new Prisma.Decimal(line.taxAmount), effectiveAt: periodDates(period).effectiveAt }));
    const groupHash = scheduledBillingGroupHash(lines);
    await tx.scheduledBillingCharge.createMany({ data: lines.map(line => ({ ...line, groupSize: lines.length, groupHash })) });
    await tx.configurationProfile.update({ where: { id: draft.id }, data: { status: "STAGED" } });
    await tx.auditEvent.create({ data: { organisationId: scope.organisationId, facilityId: tenancy.facilityId, actorId: scope.userId, action: "billing.invoice_staged", entityType: "Account", entityId: accountId, after: { period, invoiceNumber, documentId: document.id, fingerprint } } });
    return { documentId: document.id, invoiceNumber, total: bill.total, alreadyStaged: false };
  }, { isolationLevel: "Serializable", timeout: 20000 }));
}
async function postBilling(scope: RequestScope, accountId: string, period: string, fingerprint: string, actorId: string | null, scheduled: boolean, serviceDate?: string) {
  // Future-effective balances need a reliable recognition and reconciliation mechanism.
  if (periodDates(period).effectiveAt > new Date()) throw new Error("BILLING_EFFECTIVE_DATE_RECOGNITION_REQUIRED");
  // Documents snapshot the configured company information; no email or provider call occurs.
  const { tenancy } = await context(db, scope, accountId);
  const company = await getBillingDocumentCompanyDetails(scope.organisationId, tenancy.facilityId);
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id" = ${accountId} FOR UPDATE`;
    if (scheduled) {
      const { account, tenancy, profile } = await context(tx, scope, accountId);
      await tx.$queryRaw`SELECT "id" FROM "Facility" WHERE "id" = ${tenancy.facilityId} FOR UPDATE`;
      await assertDraftEligibility(tx,scope,account,tenancy,profile,period);
      const draft=await tx.configurationProfile.findFirst({where:{organisationId:scope.organisationId,facilityId:tenancy.facilityId,domain:DRAFT_DOMAIN,name:`${accountId}:${period}`,status:"READY"}});
      if (!draft || billingPeriodSchemaForDraft(draft.config).fingerprint !== fingerprint) throw new Error("BILLING_DRAFT_REVIEW");
    }
    const bill = await preview(tx, scope, accountId, period, scheduled ? nextBillingPeriod() : undefined, serviceDate);
    if (bill.fingerprint !== fingerprint) throw new Error("BILLING_PREVIEW_CHANGED");
    const invoiceNumber = `INV-${period.replace("-", "")}-${bill.accountNumber}`;
    const posted = [];
    for (const [index, line] of bill.lines.entries()) {
      posted.push(await tx.ledgerEntry.create({ data: { accountId, type: line.type, amount: line.amount, taxAmount: line.taxAmount, description: line.description, effectiveAt: periodDates(period).effectiveAt, externalRef: index === 0 ? `RENT-${period}` : `BILL-${period}-${line.key}`, createdById: actorId, metadata: { billingPeriod: period, invoiceNumber, approvalReference: bill.approvalReference, fingerprint: bill.fingerprint, chargeKey: line.key } } }));
    }
    const account = await tx.account.update({ where: { id: accountId }, data: { balance: { increment: bill.total } } });
    const invoice = await renderInvoiceDocuments({ invoiceNumber, issueDate: new Date(), serviceDate, facilityName: bill.facilityName, company, customerName: bill.customerName, accountNumber: bill.accountNumber, currentBalance: account.balance.toString(), lines: posted.map(line => ({ id: line.id, description: line.description, effectiveAt: line.effectiveAt, amount: Number(line.amount) * (line.type === "CREDIT" ? -1 : 1), taxAmount: Number(line.taxAmount) * (line.type === "CREDIT" ? -1 : 1) })) });
    const document = await tx.document.create({ data: { tenancyId: bill.tenancyId, type: "INVOICE", status: "GENERATED", storageKey: `inline:${invoice.sha256}`, content: invoice.content, sha256: invoice.sha256, pdf: { create: invoice.attachment }, externalId: invoiceNumber, idempotencyKey: `monthly-invoice:${accountId}:${period}` } });
    if (scheduled) await tx.configurationProfile.updateMany({where:{organisationId:scope.organisationId,facilityId:bill.facilityId,domain:DRAFT_DOMAIN,name:`${accountId}:${period}`,status:"READY"},data:{status:"POSTED"}});
    await tx.auditEvent.create({ data: { organisationId: scope.organisationId, facilityId: bill.facilityId, actorId, action: "billing.month_posted", entityType: "Account", entityId: accountId, after: { period, invoiceNumber, documentId: document.id, total: bill.total, taxTotal: bill.taxTotal, fingerprint, ...(serviceDate ? { serviceDate } : {}) } } });
    return { documentId: document.id, invoiceNumber, total: bill.total };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 20000 });
}

function multiPeriods(start: string, count: number) {
  periodDates(start);
  if (!Number.isInteger(count) || count < 2 || count > 12 || start < currentBillingPeriod() || start > nextBillingPeriod()) throw new Error("BILLING_MULTI_PERIOD_REVIEW");
  const [year, month] = start.split("-").map(Number);
  return Array.from({length:count},(_,index)=>new Date(Date.UTC(year,month-1+index,1)).toISOString().slice(0,7));
}
async function multiSnapshot(tx: Client, scope: RequestScope, accountId: string, start: string, count: number) {
  const periods=multiPeriods(start,count), {account,tenancy,profile}=await context(tx,scope,accountId);
  const company=await getBillingDocumentCompanyDetails(scope.organisationId,tenancy.facilityId,tx);
  const bills=[];
  for(const period of periods) { await assertDraftEligibility(tx,scope,account,tenancy,profile,period); bills.push(await preview(tx,scope,accountId,period,periods.at(-1))); }
  const totalCents=bills.reduce((sum,bill)=>sum+Math.round(bill.total*100),0);
  if(!Number.isSafeInteger(totalCents)) throw new Error("BILLING_MULTI_PERIOD_REVIEW");
  const fingerprint=createHash("sha256").update(JSON.stringify({accountId,periods,bills:bills.map(b=>b.fingerprint),company})).digest("hex");
  return {periods,bills,total:totalCents/100,fingerprint,company};
}
export async function previewMultiMonthInvoice(scope: RequestScope, accountId: string, start: string, count: number) {
  return db.$transaction(async tx => { const {company: _company,...result}=await multiSnapshot(tx,scope,accountId,start,count); void _company; return result; },{isolationLevel:"RepeatableRead",timeout:20000});
}
export async function postMultiMonthInvoice(scope: RequestScope, accountId: string, start: string, count: number, fingerprint: string) {
  // Reject future-effective charges before opening a transaction or reading account data.
  if (multiPeriods(start, count).some(period => periodDates(period).effectiveAt > new Date())) throw new Error("BILLING_EFFECTIVE_DATE_RECOGNITION_REQUIRED");
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id" = ${accountId} FOR UPDATE`;
    const snapshot=await multiSnapshot(tx,scope,accountId,start,count);
    if(snapshot.fingerprint!==fingerprint) throw new Error("BILLING_PREVIEW_CHANGED");
    if (snapshot.periods.some(period => periodDates(period).effectiveAt > new Date())) throw new Error("BILLING_EFFECTIVE_DATE_RECOGNITION_REQUIRED");
    const first=snapshot.bills[0], invoiceNumber=`INV-${start.replace("-", "")}-M-${createHash("sha256").update(`${accountId}:${snapshot.periods.at(-1)}`).digest("hex").slice(0,24)}`;
    const lines: Array<{id:string;description:string;effectiveAt:Date;amount:number;taxAmount:number}>=[];
    for(const [monthIndex,bill] of snapshot.bills.entries()) for(const [index,line] of bill.lines.entries()) {
      const period=snapshot.periods[monthIndex];
      const entry=await tx.ledgerEntry.create({data:{accountId,type:line.type,amount:line.amount,taxAmount:line.taxAmount,description:line.description,effectiveAt:periodDates(period).effectiveAt,externalRef:index===0?`RENT-${period}`:`BILL-${period}-${line.key}`,createdById:scope.userId,metadata:{billingPeriod:period,invoiceNumber,approvalReference:bill.approvalReference,fingerprint:bill.fingerprint,chargeKey:line.key}}});
      lines.push({id:entry.id,description:entry.description,effectiveAt:entry.effectiveAt,amount:Number(entry.amount)*(entry.type==="CREDIT"?-1:1),taxAmount:Number(entry.taxAmount)*(entry.type==="CREDIT"?-1:1)});
    }
    const account=await tx.account.update({where:{id:accountId},data:{balance:{increment:snapshot.total}}});
    const invoice=await renderInvoiceDocuments({invoiceNumber,issueDate:new Date(),facilityName:first.facilityName,company:snapshot.company,customerName:first.customerName,accountNumber:first.accountNumber,currentBalance:account.balance.toString(),lines});
    const doc=await tx.document.create({data:{tenancyId:first.tenancyId,type:"INVOICE",status:"GENERATED",storageKey:`inline:${invoice.sha256}`,content:invoice.content,sha256:invoice.sha256,pdf:{create:invoice.attachment},externalId:invoiceNumber,idempotencyKey:`multi-month-invoice:${accountId}:${start}:${count}`}});
    await tx.auditEvent.create({data:{organisationId:scope.organisationId,facilityId:first.facilityId,actorId:scope.userId,action:"billing.multiple_months_posted",entityType:"Account",entityId:accountId,after:{periods:snapshot.periods,invoiceNumber,documentId:doc.id,total:snapshot.total,fingerprint}}});
    return {documentId:doc.id,invoiceNumber,total:snapshot.total};
  },{isolationLevel:"Serializable",timeout:30000});
}
