import { AccountsWorkspace } from "@/components/accounts-workspace";

import { requireSession } from "@/lib/auth-guards";
import { currentRoleAccess } from "@/lib/current-role-access";

export const metadata = { title: "Accounts" };
export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ accountId?: string; documentId?: string }> }) {
  const { accountId, documentId } = await searchParams;
  const { user } = await requireSession();
  const billing = currentRoleAccess(user.roleAssignments, "billing.view");
  const sending = currentRoleAccess(user.roleAssignments, "billing.documents.send");
  const billingStores = billing.allowedFacilityIds;
  const sendingStores = sending.allowedFacilityIds;
  const invoiceFacilities = !billing.allowed || !sending.allowed ? []
    : billingStores === null ? sendingStores
    : sendingStores === null ? billingStores
    : billingStores.filter(id => sendingStores.includes(id));
  return <AccountsWorkspace initialAccountId={accountId} initialDocumentId={documentId} invoiceFacilities={invoiceFacilities}/>;
}
