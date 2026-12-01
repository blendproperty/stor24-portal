import { authErrorResponse } from "@/lib/auth-guards";
import { merchandisePosEnabled, merchandisePosSchema, recordMerchandiseSale, serializePosSale } from "@/lib/merchandise-pos";
import { MERCHANDISE_POS_PERMISSION } from "@/lib/permissions";
import { sameOrigin } from "@/lib/request-security";
import { requirePermissionScope } from "@/lib/scope";

const headers = { "Cache-Control": "private, no-store" };
const conflicts: Record<string, string> = {
  MERCHANDISE_POS_UNIT_UNAVAILABLE: "Select a valid unit at this store. If payment was approved, keep the slip and check the unit before retrying.",
  MERCHANDISE_UNAVAILABLE: "Stock or pricing changed. If payment was approved, keep the slip and ask a supervisor to reconcile it before charging again.",
  MERCHANDISE_POS_PRICE_CHANGED: "The recorded prices or payment amount do not match. Check the slip and the current basket before retrying.",
  MERCHANDISE_POS_REFERENCE_USED: "This terminal reference belongs to a different sale. Check Recent sales or the terminal slip before retrying.",
};

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: { message: "Request not allowed." } }, { status: 403, headers });
  try {
    const scope = await requirePermissionScope(MERCHANDISE_POS_PERMISSION);
    if (!merchandisePosEnabled()) {
      return Response.json({ error: { message: "Merchandise sales are paused at this terminal." } }, { status: 403, headers });
    }
    const body: unknown = await request.json().catch(() => null);
    const input = merchandisePosSchema.parse(body);
    return Response.json({ data: serializePosSale(await recordMerchandiseSale(scope, input)) }, { headers });
  } catch (error) {
    if (error instanceof Error) {
      if (Object.hasOwn(conflicts, error.message)) return Response.json({ error: { message: conflicts[error.message] } }, { status: 409, headers });
      if (error.message === "FACILITY_FORBIDDEN") return Response.json({ error: { message: "This facility is unavailable for your sales." } }, { status: 403, headers });
    }
    const response = authErrorResponse(error);
    response.headers.set("Cache-Control", headers["Cache-Control"]);
    return response;
  }
}
