import type { Prisma } from "@/generated/prisma/client";
import { isTestPayment } from "@/lib/payments/payment-evidence";

type Database=Prisma.TransactionClient;
/** A saved initial charge and unreversed, matched receipts on this exact account are required. */
export async function legacyPaymentEvidence(tx:Database,accountId:string) {
  const account=await tx.account.findUnique({where:{id:accountId},include:{payments:{include:{merchandiseOrder:{select:{id:true}}}},ledgerEntries:true,adjustments:{where:{kind:"REVERSAL",status:"POSTED"}}}});
  if(!account)return {requiredAmount:0,paidAmount:0,paymentIds:[],ready:false};
  const charges=account.ledgerEntries.filter(e=>e.type==="CHARGE" && ["Move-in charge","Move-in charge (pending lease signature)"].includes(e.description) && !account.ledgerEntries.some(r=>r.reversalOfId===e.id));
  const requiredCents=charges.reduce((sum,e)=>sum+Math.round(Number(e.amount)*100),0);
  const receipts=account.payments.filter(payment=>payment.status==="SUCCEEDED"&&payment.currency==="ZAR"&&payment.processedAt&&!payment.merchandiseOrder&&!isTestPayment(payment)&&account.ledgerEntries.some(entry=>{
    const metadata=entry.metadata as {paymentId?:string;verifiedStatus?:unknown;environment?:string}|null;
    const matches=payment.provider==="NETCASH"?metadata?.paymentId===payment.id&&Boolean(metadata.verifiedStatus)&&metadata.environment==="live":!payment.provider&&entry.externalRef===payment.idempotencyKey&&Boolean(entry.createdById);
    return matches&&entry.type==="PAYMENT"&&entry.amount.equals(payment.amount)&&!account.ledgerEntries.some(reversal=>reversal.reversalOfId===entry.id);
  }));
  const paidCents=receipts.reduce((sum,p)=>sum+Math.round(Number(p.amount)*100),0);
  const disputed = account.ledgerEntries.some(entry => {
    if (entry.type === "REFUND") return true;
    if (entry.type !== "REVERSAL") return false;
    const adjustment = account.adjustments.find(item => item.ledgerEntryId === entry.id);
    if (!adjustment?.postedAt || !adjustment.reviewedById || adjustment.reviewedById === adjustment.requestedById ||
      adjustment.postedById !== adjustment.reviewedById || entry.externalRef !== "adjustment:" + adjustment.id ||
      !adjustment.reviewReference || adjustment.sourceEntryId !== entry.reversalOfId || !entry.amount.equals(adjustment.amount)) return true;

    const source = account.ledgerEntries.find(item => item.id === adjustment.sourceEntryId);
    const payment = account.payments.find(item => item.id === adjustment.paymentId);
    return !source || source.type !== "PAYMENT" || !source.createdById || !source.amount.equals(entry.amount) ||
      account.ledgerEntries.filter(item => item.reversalOfId === source.id).length !== 1 ||
      !payment || payment.status !== "REVERSED" || payment.provider !== null || payment.method !== "EFT" ||
      payment.currency !== "ZAR" || !payment.processedAt || payment.merchandiseOrder || isTestPayment(payment) ||
      !payment.amount.equals(entry.amount) || source.externalRef !== payment.idempotencyKey;
  });
  return {requiredAmount:requiredCents/100,paidAmount:paidCents/100,paymentIds:receipts.map(p=>p.id),ready:account.currency==="ZAR"&&Number.isSafeInteger(requiredCents)&&Number.isSafeInteger(paidCents)&&requiredCents>0&&paidCents>=requiredCents&&!disputed};
}
