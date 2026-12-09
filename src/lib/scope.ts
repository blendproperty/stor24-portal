import { db } from "@/lib/db";
import { requirePermission, requireSession } from "@/lib/auth-guards";
import { HIKCENTRAL_PHOTO_SEND_PERMISSION } from "@/lib/permissions";

export type RequestScope = {
  userId: string;
  organisationId: string;
  facilityIds: string[];
  unrestrictedFacilities: boolean;
};
export type FacilityScope = Pick<RequestScope, "organisationId" | "facilityIds" | "unrestrictedFacilities">;

export async function requireScope(): Promise<RequestScope> {
  const session = await requireSession();
  const user = await db.user.findUnique({
    where: { id: session.userId },
    include: { roleAssignments: { include: { role: true } } },
  });
  if (!user?.active) throw new Error("UNAUTHENTICATED");
  const assignments = user.roleAssignments;
  if (!assignments.length) throw new Error("FORBIDDEN");
  return {
    userId: user.id,
    organisationId: user.organisationId,
    facilityIds: assignments.flatMap((assignment) => assignment.facilityId ? [assignment.facilityId] : []),
    unrestrictedFacilities: assignments.some((assignment) => !assignment.facilityId),
  };
}

export async function requirePermissionScope(permission: string, facilityId?: string): Promise<RequestScope> {
  const auth = await requirePermission(permission, facilityId);
  return {
    userId: auth.user.id,
    organisationId: auth.organisationId,
    facilityIds: auth.allowedFacilityIds ?? [],
    unrestrictedFacilities: auth.allowedFacilityIds === null,
  };
}

export async function requireHikCentralPhotoSendScope(access: RequestScope) {
  try {
    await requirePermissionScope("integrations.manage");
    return { scope: access, canSendSynthetic: true };
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "FORBIDDEN") throw error;
  }
  const send = await requirePermissionScope(HIKCENTRAL_PHOTO_SEND_PERMISSION);
  const facilityIds = access.unrestrictedFacilities
    ? send.facilityIds
    : send.facilityIds.filter(id => access.facilityIds.includes(id));
  if (!facilityIds.length) throw Error("FORBIDDEN");
  return { scope: { ...access, facilityIds, unrestrictedFacilities: false }, canSendSynthetic: false };
}

export function facilityWhere(scope: FacilityScope) {
  return {
    organisationId: scope.organisationId,
    ...(scope.unrestrictedFacilities ? {} : { id: { in: scope.facilityIds } }),
  };
}

export async function requireFacility(scope: FacilityScope, facilityId: string) {
  const facility = await db.facility.findFirst({ where: { AND: [{ id: facilityId }, facilityWhere(scope)] } });
  if (!facility) throw new Error("FACILITY_FORBIDDEN");
  return facility;
}
