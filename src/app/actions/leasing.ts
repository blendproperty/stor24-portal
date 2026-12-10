"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { moveIn } from "@/lib/leasing-service";
import { dispatchBlendSignLease } from "@/lib/blendsign-lease-service";
import { requireScope } from "@/lib/scope";
import { moveInSchema } from "@/lib/validators";
import { confirmReservationMoveIn, saveStaffUseException } from "@/lib/reservation-move-in";
import { db } from "@/lib/db";
import { facilityWhere, requirePermissionScope } from "@/lib/scope";
import { confirmLegacyHandover } from "@/lib/legacy-handover";
import { cancellationMessages, cancelBeforeHandover } from "@/lib/cancel-before-handover";

const text = (data: FormData, key: string) => String(data.get(key) ?? "").trim() || undefined;
const number = (data: FormData, key: string) => text(data, key) ? Number(text(data, key)) : undefined;

export async function saveStaffUseExceptionAction(data: FormData): Promise<{ error: string }> {
  const reservationId = text(data, "reservationId");
  const decision = text(data, "decision");
  const reason = text(data, "reason");
  const requestId = text(data, "requestId");
  if (!reservationId || reservationId.length > 100 || data.get("staffUseConfirmed") !== "on") {
    return { error: "Confirm the staff-use decision for this booking." };
  }
  const input: Parameters<typeof saveStaffUseException>[2] | null = decision === "request" && reason && reason.length >= 10 && reason.length <= 500
    ? { action: "request" as const, reason }
    : (decision === "approve" || decision === "decline" || decision === "withdraw") && requestId && requestId.length === 36
      ? { action: decision, requestId }
      : null;
  if (!input) return { error: "Enter a staff-use reason or select the current request to review." };
  const scope = await requirePermissionScope(input.action === "request" ? "adjustments.request" : "adjustments.approve");
  try {
    await saveStaffUseException(scope, reservationId, input);
  } catch (error) {
    const messages: Record<string, string> = {
      STAFF_USE_UNAVAILABLE: "This booking no longer meets the requirements for a staff-use exception.",
      STAFF_USE_CHANGED: "The booking or request changed. Refresh and review the current details.",
      STAFF_USE_SELF_APPROVAL: "A different authorised staff member must review the request.",
    };
    if (error instanceof Error && Object.hasOwn(messages, error.message)) return { error: messages[error.message] };
    throw error;
  }
  revalidatePath("/operations/move-in");
  redirect(`/operations/move-in?reservation=${encodeURIComponent(reservationId)}#staff-use-exception`);
}

export async function cancelBeforeHandoverAction(data: FormData): Promise<{ error: string } | undefined> {
  const reservationId = text(data, "reservationId");
  const reason = text(data, "reason");
  if (!reservationId || reservationId.length > 100 || !reason || reason.length > 500 || data.get("keysNotHandedOver") !== "on") {
    return { error: "Enter a reason and confirm that the keys were never handed over." };
  }
  const scope = await requirePermissionScope("reservations.manage");
  try {
    await cancelBeforeHandover(scope, reservationId, reason);
  } catch (error) {
    const message = error instanceof Error ? cancellationMessages[error.message] : undefined;
    if (message) return { error: message };
    throw error;
  }
  for (const path of ["/tenants", "/units", "/reservations", "/leads", "/operations/accounts", "/operations/move-in", "/my"]) revalidatePath(path);
  redirect(`/operations/move-in?reservation=${encodeURIComponent(reservationId)}`);
}

/**
 * Creates the pending lease, then continues directly to assisted signing.
 * Email follow-up is an explicit alternative. Saved signing evidence still
 * determines completion; opening a signing session never completes a lease.
 */
export async function moveInAction(data: FormData) {
  const parsed = moveInSchema.parse({ reservationId: text(data, "reservationId"), facilityId: text(data, "facilityId"), customerId: text(data, "customerId"), unitId: text(data, "unitId"), startDate: text(data, "startDate"), monthlyRate: number(data, "monthlyRate"), initialCharge: number(data, "initialCharge") ?? 0, initialRentPolicy: text(data,"initialRentMode") && text(data,"initialRentMode") !== "MANUAL" ? {mode:text(data,"initialRentMode"),cutoffDay:number(data,"initialRentCutoff"),approvalReference:text(data,"initialRentApproval")} : undefined, accessState: "PENDING", paymentMethod: text(data, "paymentMethod") });
  const scope = await requirePermissionScope("move_in.create", parsed.facilityId);
  const paperAgreement = data.get("invitationDelivery") === "PAPER";
  const result = await moveIn(scope, { ...parsed, paperAgreement });
  const invitationDelivery = data.get("invitationDelivery") === "EMAIL" ? "EMAIL" : "ASSISTED";
  try {
    if (!paperAgreement) await dispatchBlendSignLease(scope, result, { ...parsed, invitationDelivery });
  } catch {
    // Preserve the saved booking/account and offer recovery without a second move-in.
    revalidatePath("/operations/accounts");
    redirect(`/operations/lease-signing?document=${encodeURIComponent(result.document.id)}&dispatch=failed`);
  }
  revalidatePath("/tenants"); revalidatePath("/operations/accounts");
  redirect(invitationDelivery === "ASSISTED" ? `/operations/lease-signing?document=${encodeURIComponent(result.document.id)}` : `/operations/accounts?accountId=${encodeURIComponent(result.tenancy.accountId)}`);
}

export async function confirmReservationMoveInAction(data: FormData): Promise<{ error: string } | undefined> {
  const reservationId = text(data, "reservationId");
  const pastHandover = data.get("pastHandover") === "on";
  const handedOverOn = pastHandover ? text(data, "handedOverOn") : undefined;
  if (pastHandover && !handedOverOn) return { error: "Enter the actual move-in date." };
  if (!reservationId || data.get("handoverConfirmed") !== "on") return {
    error: pastHandover ? "Confirm the customer has already moved in and has access." : "Confirm the customer's identity and key handover before continuing.",
  };
  const visible = await requireScope();
  const reservation = await db.reservation.findFirst({ where: { id: reservationId, facility: facilityWhere(visible) }, select: { facilityId: true } });
  if (!reservation) return { error: "This booking is unavailable. Refresh and select it again." };
  const scope = await requirePermissionScope("move_in.create", reservation.facilityId);
  try {
    await confirmReservationMoveIn(scope, reservationId, handedOverOn);
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "MOVE_IN_HANDOVER_DATE") return { error: "Enter a valid move-in date on or before today." };
    if (["FLOOR_NOT_OPERATIONAL", "MOVE_IN_NOT_READY", "MOVE_IN_REVIEW_REQUIRED", "MOVE_IN_DOCUMENT_REVIEW", "CONFLICT"].includes(code)) {
      return { error: pastHandover
        ? "The earlier move-in could not be recorded. Refresh and check the staff-use approval, agreement, payment, identity and unit availability."
        : "The booking cannot be moved in yet. Refresh to check the signed agreement, cleared payment, accepted ID, approved access photo, move-in date and unit availability. No handover was recorded." };
    }
    throw error;
  }
  for (const path of ["/tenants", "/units", "/reservations", "/operations/accounts", "/operations/move-in", "/my"]) revalidatePath(path);
  redirect(`/operations/move-in?reservation=${encodeURIComponent(reservationId)}`);
}

export async function confirmLegacyHandoverAction(data:FormData):Promise<{error:string}|undefined> {
  const id=text(data,"tenancyId");
  const pastHandover = data.get("pastHandover") === "on";
  const handedOverOn = pastHandover ? text(data, "handedOverOn") : undefined;
  if (pastHandover && !handedOverOn) return {error:"Enter the date the keys were handed over."};
  if(!id || data.get("handoverConfirmed")!=="on")return {error:pastHandover ? "Confirm the handover from the customer’s records." : "Check the original identity document and confirm that keys are being handed over."};
  const visible=await requireScope();
  const tenancy=await db.tenancy.findFirst({where:{id,facility:facilityWhere(visible)},select:{facilityId:true}});
  if(!tenancy)return {error:"This lease is unavailable. Refresh and try again."};
  const scope=await requirePermissionScope("move_in.create",tenancy.facilityId);
  try {await confirmLegacyHandover(scope,id,true,text(data,"leadId"),handedOverOn);}
  catch (error) {
    if (error instanceof Error && error.message === "MOVE_IN_HANDOVER_DATE") return {error:"Enter a valid handover date on or before today."};
    return {error:"Handover could not be recorded. Refresh to check its status and the remaining checks before retrying."};
  }
  for(const path of ["/tenants","/units","/reservations","/operations/accounts","/operations/move-in","/my"])revalidatePath(path);
  redirect(pastHandover ? `/operations/move-in#handover-${encodeURIComponent(id)}` : "/operations/move-in");
}
