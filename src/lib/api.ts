import { ZodError } from "zod";

const fieldLabels = new Map(Object.entries({
  email: "email address", phone: "phone number", firstName: "first name", lastName: "last name",
  facilityId: "store", unitId: "unit", customerId: "customer", accountId: "account", amount: "amount",
  startDate: "start date", endDate: "end date", date: "date", name: "name", reason: "reason",
  reference: "reference", paymentMethod: "payment method", notes: "notes", password: "password",
}));

export function validationError(error: ZodError, includeFields = false) {
  const fields = error.flatten().fieldErrors;
  const labels = Object.keys(fields).flatMap(key => fieldLabels.get(key) ?? []).slice(0, 3);
  const message = labels.length ? "Check your " + labels.join(", ") + " before submitting again." :
    "Check the required fields and the format of your entries before submitting again.";
  return Response.json({ error: { code: "VALIDATION_ERROR", message, ...(includeFields ? { fields } : {}) } }, { status: 422 });
}

export const unexpectedError = "We could not confirm the result. Check the latest record before repeating the action. If this continues, tell support what you were doing and the time.";

export function apiError(error: unknown) {
  if (error instanceof ZodError) return validationError(error);
  if (error instanceof Error && error.message === "LEAD_LOSS_REASON_REQUIRED") return Response.json({ error: { code: error.message, message: "Enter a loss reason. If you choose Other, add notes explaining why." } }, { status: 422 });
  if (error instanceof Error && error.message === "UNIT_STRUCTURE_PROTECTED") return Response.json({ error: { code: error.message, message: "This unit has a live booking or occupancy. Its physical details and availability require an approved operational workflow." } }, { status: 409 });
  const message = error instanceof Error ? error.message : "INTERNAL_ERROR";
  if (message === "SIGNED_RESERVATION_REQUIRES_HANDOVER") return Response.json({ error: { code: message, message: "Open the signed reservation in Move in to cancel it before key handover, or refresh its current status." } }, { status: 409 });
  if (message === "PRICE_GOVERNED_WORKFLOW_REQUIRED") return Response.json({ error: { code: message, message: "Saved online booking particulars require the booking price review workflow. Signed or paid bookings need finance review." } }, { status: 409 });
  if (message === "UAT_RESET_STOCK_REVIEW_REQUIRED") return Response.json({ error: { code: message, message: "Nothing was cleared. Merchandise stock reservations do not match the orders. Review the stock holds before resetting." } }, { status: 409 });
  if (message === "UAT_RESET_SCOPE_CONFLICT") return Response.json({ error: { code: message, message: "Nothing was cleared. A linked order or debit batch includes records outside this organisation. Review those links before resetting." } }, { status: 409 });
  if (message === "MOVE_OUT_DATE_RESTRICTED") return Response.json({ error: { code: message, message: "This date is not allowed by the store's saved move-out rules. Choose an allowed date. Dates are checked in South African time." } }, { status: 409 });
  if (message === "MOVE_OUT_POLICY_REVIEW") return Response.json({ error: { code: message, message: "The store's move-out date settings need administrator review before this move-out can proceed." } }, { status: 409 });
  if (message === "FLOOR_NOT_OPERATIONAL") return Response.json({ error: { code: message, message: "This floor is not operational. Please select a unit on an open floor." } }, { status: 409 });
  if (message === "INVALID_JSON") return Response.json({ error: { code: message, message: "The submitted details could not be read. Reload the form and check your entries before submitting again." } }, { status: 400 });
  if (message === "MFA_REQUIRED") return Response.json({ error: { code: message, message: "Complete two-step verification, then reopen this page." } }, { status: 403 });
  const status = message === "UNAUTHENTICATED" ? 401 : ["FORBIDDEN", "FACILITY_FORBIDDEN", "FOLLOWUP_STAFF_FORBIDDEN", "PERSONAL_EXPORT_FORBIDDEN", "REPORT_SHARING_FORBIDDEN", "STAFF_EMAIL_FORBIDDEN", "STAFF_EMAIL_RECIPIENT_FORBIDDEN", "DEBICHECK_SECOND_TRANSPORT_FORBIDDEN"].includes(message) ? 403 : message === "NOT_FOUND" ? 404 : message === "CONFLICT" ? 409 : 500;
  const feedback = {
    401: "Sign in again, then reopen this page.",
    403: message === "FACILITY_FORBIDDEN" ? "Choose a store you have access to or ask a manager to check your store access." :
      "You do not have access to this action. Check the selected store or ask a manager to review your permissions.",
    404: "This record could not be found. Refresh the list and select the record again.",
    409: "This action conflicts with the current record. Refresh and review the latest details before trying again.",
    500: unexpectedError,
  };
  return Response.json({ error: { code: status === 500 ? "INTERNAL_ERROR" : message, message: feedback[status] } }, { status });
}

export async function jsonBody(request: Request) {
  try { return await request.json(); } catch { throw new Error("INVALID_JSON"); }
}
