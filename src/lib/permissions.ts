export const MERCHANDISE_POS_PERMISSION = "merchandise.pos";

export function scopedRolePermissions(assignment: { facilityId: string | null; role: { permissions: string[] } }) {
  return assignment.facilityId === null
    ? assignment.role.permissions.filter(permission => permission !== MERCHANDISE_POS_PERMISSION)
    : assignment.role.permissions;
}

export function permissionMatches(granted: string, required: string): boolean {
  if (required === MERCHANDISE_POS_PERMISSION) {
    return granted === MERCHANDISE_POS_PERMISSION || permissionMatches(granted, "inventory.manage");
  }
  if (required === "data.personal_export" || required === "customer_history.export") return granted === required;
  return granted === "*" || granted === required ||
    (granted.endsWith(".*") && required.startsWith(granted.slice(0, -1))) ||
    (granted === "*.view" && required.endsWith(".view"));
}

export function hasPermission(grants: string[], required: string) {
  return grants.some((granted) => permissionMatches(granted, required));
}

export function permissionGranted(grants: string[], permission: string) {
  return hasPermission(grants, permission);
}
