import { createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { MERCHANDISE_POS_PERMISSION } from "@/lib/permissions";

const organisationSlug = "stor24";

const facilityManagerPermissions = [
  "collection_schedules.view", "collection_schedules.manage", "collection_schedules.approve", "staff_event_emails.view",
  "staff_event_emails.manage", "staff_event_emails.approve", "reservation_prices.view", "reservation_prices.propose",
  "reservation_prices.approve", "customer_history.export", "leads.*", "reservations.*",
  "move_in.create", "operations.view", "operations.manage", "receipt_review.view",
  "receipt_review.capture", "receipt_review.propose", "receipt_review.approve", "receipt_review.bank_sources",
  "receipt_review.post", "settlements.view", "settlements.import", "settlements.manage",
  "settlements.approve", "settlements.export", "payments.refund_prepare", "payments.refund_review",
  "payments.refund_reserve", "payments.refund_release_review", "adjustments.view", "adjustments.request",
  "adjustments.approve", "adjustments.record_refund", "billing.view", "billing.manage",
  "billing.schedule.manage", "billing.documents.send", "debit_orders.view", "debit_orders.manage",
  "debit_orders.submit", "ledger.view", "ledger.*", "payments.view",
  "payments.manage", "payments.bank_auth_review", "payments.bank_auth_submit", "payments.bank_auth_status",
  "payments.*", "collections.*", "collections.view", "collections.manage",
  "collections.policy", "collections.export", "identity.review", "access.view",
  "access.manage", "access.suspend", "access.restore", "facility.*",
  "inventory.view", "inventory.*", "merchandise.pos", "daily_close.*", "facility_map.view",
  "reports.view", "reports.financial", "reports.sales", "reports.collections",
  "reports.export", "reports.schedule", "communications.view",
];

export function hashInvitationToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function createInvitationToken() {
  return randomBytes(32).toString("base64url");
}

export async function ensureStor24Workspace() {
  const organisation = await db.organisation.upsert({
    where: { slug: organisationSlug },
    update: {},
    create: {
      name: "Stor24",
      slug: organisationSlug,
    },
  });

  await Promise.all([
    db.facility.upsert({
      where: { organisationId_code: { organisationId: organisation.id, code: "RANDBURG" } },
      update: {},
      create: { organisationId: organisation.id, name: "Stor24 Randburg", code: "RANDBURG" },
    }),
    ...[
      { name: "Organisation owner", permissions: ["*"] },
      { name: "Facility manager", permissions: facilityManagerPermissions },
      { name: "Sales / leasing", permissions: ["leads.*", "reservations.*", "move_in.create", "operations.view", "facility_map.view", "phone.view", "reports.sales", "communications.view"] },
      { name: "Customer service operator", permissions: ["leads.*", "reservations.*", "move_in.create", "operations.view", "operations.manage", "facility_map.view", "phone.view", "communications.view", "customer_history.export", "reservation_prices.view", "reservation_prices.propose", MERCHANDISE_POS_PERMISSION] },
      { name: "Collections", permissions: ["collections.*", "access.suspend", "access.restore", "reports.collections", "communications.view"] },
      { name: "Finance", permissions: ["ledger.*", "payments.*", "daily_close.*", "configuration.view", "reports.view", "reports.financial", "reports.export", "reports.schedule", "integrations.view"] },
      { name: "Auditor / read only", permissions: ["*.view", "reports.financial", "reports.export"] },
    ].map((role) =>
      db.role.upsert({
        where: { organisationId_name: { organisationId: organisation.id, name: role.name } },
        update: { permissions: role.permissions },
        create: { organisationId: organisation.id, ...role },
      }),
    ),
  ]);

  return organisation;
}

export async function expireOldInvitations() {
  await db.userInvitation.updateMany({
    where: { status: "PENDING", expiresAt: { lt: new Date() } },
    data: { status: "EXPIRED" },
  });
}
