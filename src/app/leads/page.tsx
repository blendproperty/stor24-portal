import { LeadsWorkspace } from "@/components/leads-workspace";
import { requirePermission } from "@/lib/auth-guards";
import { currentRoleAccess } from "@/lib/current-role-access";
export const metadata = { title: "Leads & sales performance" };
export default async function LeadsPage({ searchParams }: {searchParams: Promise<{customer?: string; lead?: string; view?: string}>}) {
  const params = await searchParams;
  const { user } = await requirePermission("leads.view");
  return <LeadsWorkspace
    initialCustomerId={params.customer}
    initialLeadId={params.lead}
    followupsDue={params.view === "due"}
    canReviewGoogle={currentRoleAccess(user.roleAssignments, "leads.manage").allowed}
  />;
}
