import { leadsWorkspace, leadsWorkspaceCursor } from "@/lib/leads-workspace-service";
import { requirePermissionScope } from "@/lib/scope";
import { requireSession } from "@/lib/auth-guards";
import { currentRoleAccess } from "@/lib/current-role-access";
import { apiError } from "@/lib/api";
export async function GET(request: Request) {
  try {
    const scope = await requirePermissionScope("leads.view");
    const session = await requireSession();
    const params = new URL(request.url).searchParams;
    const before = params.get("before");
    const beforeId = params.get("beforeId");
    const cursor = before !== null || beforeId !== null ? leadsWorkspaceCursor.safeParse([before, beforeId]) : undefined;
    if (cursor && !cursor.success) return Response.json({ error: { code: "INVALID_CURSOR", message: "The enquiry history cursor is invalid." } }, { status: 400 });
    const data = await leadsWorkspace(scope, params.get("view") === "due", cursor?.data);
    return Response.json({ data: { ...data, canDeleteTests: currentRoleAccess(session.user.roleAssignments).owner, facilities: data.facilities.map(f => ({ ...f,
      canCreate: currentRoleAccess(session.user.roleAssignments, "leads.create", f.id).allowed,
      canManage: currentRoleAccess(session.user.roleAssignments, "leads.manage", f.id).allowed,
      canReserve: currentRoleAccess(session.user.roleAssignments, "reservations.manage", f.id).allowed,
    })) } }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error); }
}
