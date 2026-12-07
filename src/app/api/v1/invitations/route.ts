import { MIDPOINT_FINANCIAL_REPORTING_ROLE, validMidpointFinancialReportingScope } from "@/lib/midpoint-financial-reporting";
import { addDays } from "date-fns";
import { db } from "@/lib/db";
import {
  createInvitationToken,
  expireOldInvitations,
  hashInvitationToken,
} from "@/lib/invitation-service";
import { createInvitationSchema } from "@/lib/validators";
import { requireOwner } from "@/lib/auth-guards";
import { emailProvider } from "@/lib/email";
import { MIDPOINT_JOB_CARD_ROLE, validMidpointJobCardRole } from "@/lib/maintenance-job-policy";
import { invitationEmail } from "@/lib/invitation-email";

export const dynamic = "force-dynamic";

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const allowedOrigins = new Set([new URL(request.url).origin, process.env.APP_URL].filter(Boolean));
  return allowedOrigins.has(origin);
}

export async function GET() {
  await requireOwner();
  const organisation = await db.organisation.findUniqueOrThrow({ where: { id: (await requireOwner()).user.organisationId } });
  await expireOldInvitations();

  const [invitations, users, roles, facilities] = await Promise.all([
    db.userInvitation.findMany({
      where: { organisationId: organisation.id },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    db.user.findMany({
      where: { organisationId: organisation.id },
      include: { roleAssignments: { include: { role: true, facility: true } }, mfaCredential: { select: { enabledAt: true } } },
      orderBy: { name: "asc" },
      take: 100,
    }),
    db.role.findMany({ where: { organisationId: organisation.id, NOT: { name: { startsWith: "Custom access · " } } }, select: { name: true, permissions: true }, orderBy: { name: "asc" } }),
    db.facility.findMany({ where: { organisationId: organisation.id, active: true }, select: { name: true, code: true }, orderBy: { name: "asc" } }),
  ]);

  return Response.json({
    data: invitations.map((invitation) => ({
      id: invitation.id,
      name: invitation.name,
      email: invitation.email,
      roleName: invitation.roleName,
      facilityCode: invitation.facilityCode,
      status: invitation.status,
      expiresAt: invitation.expiresAt.toISOString(),
      createdAt: invitation.createdAt.toISOString(),
    })),
    users: users.map((user) => ({
      id: user.id,
      name: user.name,
      email: user.email,
      active: user.active,
      role: user.roleAssignments[0]?.role.name ?? "Unassigned",
      scope: user.roleAssignments[0]?.facility?.name ?? "All facilities",
      permissions: user.roleAssignments[0]?.role.permissions ?? [],
      mfaEnabled: Boolean(user.mfaCredential?.enabledAt),
    })),
    roles,
    facilities,
  });
}

export async function POST(request: Request) {
  const actor = await requireOwner();
  if (!isSameOrigin(request)) {
    return Response.json({ error: { code: "ORIGIN_REJECTED", message: "The request origin is not allowed." } }, { status: 403 });
  }

  const parsed = createInvitationSchema.safeParse(await request.json());
  if (!parsed.success) {
    return Response.json(
      { error: { code: "VALIDATION_ERROR", message: "Check the invitation details.", fields: parsed.error.flatten().fieldErrors } },
      { status: 422 },
    );
  }

  if (parsed.data.roleName === "Facility manager") {
    const facility = parsed.data.facilityCode && await db.facility.findUnique({ where: { organisationId_code: { organisationId: actor.user.organisationId, code: parsed.data.facilityCode } }, select: { id: true } });
    if (!facility) return Response.json({ error: { code: "FACILITY_REQUIRED", message: "Choose a valid facility for a facility manager." } }, { status: 422 });
  }

  if (parsed.data.roleName === MIDPOINT_FINANCIAL_REPORTING_ROLE) {
    const organisationId = actor.user.organisationId;
    const [role, facility] = await Promise.all([
      db.role.findUnique({ where: { organisationId_name: { organisationId, name: MIDPOINT_FINANCIAL_REPORTING_ROLE } } }),
      parsed.data.facilityCode ? db.facility.findUnique({ where: { organisationId_code: { organisationId, code: parsed.data.facilityCode } } }) : null,
    ]);
    if (!validMidpointFinancialReportingScope(role?.permissions, facility)) {
      return Response.json({ error: { code: "REPORTING_SCOPE_REQUIRED", message: "Choose Store 1 - Midpoint for this reporting role." } }, { status: 422 });
    }
  }

  const jobCardInvite = parsed.data.roleName === MIDPOINT_JOB_CARD_ROLE;
  if (jobCardInvite) {
    if (!request.headers.has("origin")) return Response.json({ error: { code: "ORIGIN_REJECTED", message: "The request origin is required." } }, { status: 403 });
    const organisationId = actor.user.organisationId;
    const [role, facility] = await Promise.all([
      db.role.findUnique({ where: { organisationId_name: { organisationId, name: MIDPOINT_JOB_CARD_ROLE } } }),
      parsed.data.facilityCode ? db.facility.findUnique({ where: { organisationId_code: { organisationId, code: parsed.data.facilityCode } } }) : null,
    ]);
    if (!role || !validMidpointJobCardRole(parsed.data.email, role.permissions, facility)) {
      return Response.json({ error: { code: "JOB_CARD_SCOPE_REQUIRED", message: "Choose Carlo’s work email and Store 1 - Midpoint for this role." } }, { status: 422 });
    }
  }

  const organisation = await db.organisation.findUniqueOrThrow({ where: { id: actor.user.organisationId } });
  await expireOldInvitations();

  const token = createInvitationToken();
  const result = await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${organisation.id + ":" + parsed.data.email}, 0))`;
    const [existingUser, existingInvitation] = await Promise.all([
      tx.user.findUnique({ where: { organisationId_email: { organisationId: organisation.id, email: parsed.data.email } } }),
      tx.userInvitation.findFirst({ where: { organisationId: organisation.id, email: parsed.data.email, status: "PENDING" } }),
    ]);
    if (existingUser) return { error: { code: "USER_EXISTS", message: "This email already belongs to a user account. Delete that account before inviting this email again." } };
    if (existingInvitation) return { error: { code: "INVITATION_EXISTS", message: "A pending invitation already exists for this email." } };

    const invitation = await tx.userInvitation.create({
      data: {
        organisationId: organisation.id,
        ...parsed.data,
        facilityCode: parsed.data.facilityCode || null,
        tokenHash: hashInvitationToken(token),
        expiresAt: addDays(new Date(), 7),
        invitedByName: actor.name,
      },
    });
    await tx.auditEvent.create({
      data: {
        organisationId: organisation.id,
        action: "user.invitation.created",
        entityType: "UserInvitation",
        entityId: invitation.id,
        actorId: actor.user.id,
        after: { email: invitation.email, roleName: invitation.roleName, facilityCode: invitation.facilityCode },
      },
    });
    return { invitation };
  });
  if (!result.invitation) return Response.json({ error: result.error }, { status: 409 });
  const { invitation } = result;

  const appUrl = process.env.APP_URL || new URL(request.url).origin;
  const inviteUrl = `${appUrl}/invite/${token}`;
  if (jobCardInvite) {
    return Response.json(
      { data: { id: invitation.id, status: invitation.status, expiresAt: invitation.expiresAt.toISOString(), delivery: "MANUAL", inviteUrl } },
      { status: 201, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  try {
    await emailProvider().send({ to: invitation.email, dlp: { organisationId: actor.user.organisationId, actorId: actor.user.id, resourceId: invitation.id, approvedRecipient: invitation.email }, ...invitationEmail({ name: invitation.name, invitedByName: invitation.invitedByName, roleName: invitation.roleName, inviteUrl, expiresAt: invitation.expiresAt }) });
  } catch {
    await db.userInvitation.update({ where: { id: invitation.id }, data: { status: "REVOKED", revokedAt: new Date() } });
    return Response.json({ error: { code: "DELIVERY_FAILED", message: "The invitation email could not be delivered. Check the email provider configuration and retry." } }, { status: 503 });
  }
  return Response.json(
    {
      data: {
        id: invitation.id,
        status: invitation.status,
        expiresAt: invitation.expiresAt.toISOString(),
        delivery: "SENT",
      },
    },
    { status: 201 },
  );
}
