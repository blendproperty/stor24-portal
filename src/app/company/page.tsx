import { currentRoleAccess } from "@/lib/current-role-access";
import { requireSession } from "@/lib/auth-guards";
import { CompanyWorkspace } from "@/components/company-workspace";

export const metadata = { title: "Company setup" };

export default async function CompanyPage() {
  const { user } = await requireSession();
  return <CompanyWorkspace canManageInvoiceBanking={currentRoleAccess(user.roleAssignments).owner} />;
}

