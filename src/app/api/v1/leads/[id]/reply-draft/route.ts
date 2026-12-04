import { apiError } from "@/lib/api";
import { db } from "@/lib/db";
import { generateMidpointDraft, midpointDraftEnabled, midpointDraftInput } from "@/lib/midpoint-lead-draft";
import { eligibleMidpointLead, midpointLeadSlug } from "@/lib/midpoint-lead-followup";
import { rateLimit, sameOrigin } from "@/lib/request-security";
import { facilityWhere, requirePermissionScope } from "@/lib/scope";
import { southAfricaDateKey } from "@/lib/south-africa-time";

const headers = { "Cache-Control": "private, no-store" };
const failure = (message: string, status: number) => Response.json({ error: { message } }, { status, headers });

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    if (!sameOrigin(request)) return failure("Request rejected.", 403);
    const visible = await requirePermissionScope("leads.view");
    const { id } = await context.params;
    const lead = await db.lead.findFirst({
      where: { id, facility: { ...facilityWhere(visible), active: true, publicSlug: midpointLeadSlug } },
      select: {
        facilityId: true, stage: true, source: true, productLine: true, expectedMoveIn: true,
        customer: { select: { email: true } },
        desiredUnitType: { select: { name: true } },
        reservations: { select: { status: true, journey: true } },
      },
    });
    if (!lead) return failure("This Midpoint enquiry is unavailable.", 404);
    const scope = await requirePermissionScope("leads.manage", lead.facilityId);
    if (!eligibleMidpointLead(lead)) return failure("This enquiry is no longer eligible for a sales reply draft.", 409);
    if (!midpointDraftEnabled()) return failure("AI drafts are unavailable. You can still write and copy a reply.", 503);

    const input = midpointDraftInput.safeParse(await request.json().catch(() => null));
    if (!input.success) return failure("Keep the reply context within 500 characters.", 422);
    if (await rateLimit(`midpoint-lead-draft:${scope.organisationId}:${scope.userId}`, 20, 60 * 60_000)) {
      return failure("The hourly draft limit has been reached. You can still write a reply.", 429);
    }
    try {
      const reply = await generateMidpointDraft({
        product: lead.productLine === "MICRO_WAREHOUSE" ? "micro warehousing" : "self-storage",
        expectedMoveIn: lead.expectedMoveIn ? southAfricaDateKey(lead.expectedMoveIn) : null,
        unitType: lead.desiredUnitType?.name.slice(0, 120) ?? null,
        stage: lead.stage,
        context: input.data.context,
      });
      return Response.json({ data: { reply } }, { headers });
    } catch {
      return failure("AI could not generate a reply. Try again or write your own.", 502);
    }
  } catch (error) {
    return apiError(error);
  }
}
