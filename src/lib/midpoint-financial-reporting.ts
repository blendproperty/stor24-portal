export const MIDPOINT_FINANCIAL_REPORTING_ROLE = "Midpoint financial reporting";
export const MIDPOINT_FINANCIAL_REPORTING_STORE = "Store 1 - Midpoint";
export const MIDPOINT_FINANCIAL_REPORTING_PERMISSIONS = ["reports.financial", "reports.export", "collections.view"] as const;

export function validMidpointFinancialReportingScope(
  permissions: readonly string[] | undefined,
  facility: { name: string; active: boolean } | null,
) {
  return facility?.name === MIDPOINT_FINANCIAL_REPORTING_STORE && facility.active &&
    permissions?.length === MIDPOINT_FINANCIAL_REPORTING_PERMISSIONS.length &&
    MIDPOINT_FINANCIAL_REPORTING_PERMISSIONS.every(permission => permissions.includes(permission));
}
