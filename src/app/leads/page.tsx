import { LeadsWorkspace } from "@/components/leads-workspace";
import { requirePermission } from "@/lib/auth-guards";
import { currentRoleAccess } from "@/lib/current-role-access";
import Link from "next/link";
export const metadata = { title: "Leads & sales performance" };
export default async function LeadsPage({ searchParams }: {searchParams: Promise<{customer?: string; lead?: string; view?: string}>}) {
  const params = await searchParams;
  const { user } = await requirePermission("leads.view");
  return <>
    {currentRoleAccess(user.roleAssignments, "leads.manage").allowed &&
      <Link href="/leads/google-review" className="button button-secondary">Review held Google Ads enquiries</Link>}
    <LeadsWorkspace initialCustomerId={params.customer} initialLeadId={params.lead} followupsDue={params.view === "due"}/>
  </>;
}
