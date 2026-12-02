DO $$
DECLARE
  organisation_id text;
  manager_role_id text;
  midpoint_id text;
  staff record;
  staff_ids text[] := ARRAY[]::text[];
  manager_permissions text[] := ARRAY[
    'collection_schedules.view', 'collection_schedules.manage', 'collection_schedules.approve', 'staff_event_emails.view',
    'staff_event_emails.manage', 'staff_event_emails.approve', 'reservation_prices.view', 'reservation_prices.propose',
    'reservation_prices.approve', 'customer_history.export', 'leads.*', 'reservations.*',
    'move_in.create', 'operations.view', 'operations.manage', 'receipt_review.view',
    'receipt_review.capture', 'receipt_review.propose', 'receipt_review.approve', 'receipt_review.bank_sources',
    'receipt_review.post', 'settlements.view', 'settlements.import', 'settlements.manage',
    'settlements.approve', 'settlements.export', 'payments.refund_prepare', 'payments.refund_review',
    'payments.refund_reserve', 'payments.refund_release_review', 'adjustments.view', 'adjustments.request',
    'adjustments.approve', 'adjustments.record_refund', 'billing.view', 'billing.manage',
    'billing.schedule.manage', 'billing.documents.send', 'debit_orders.view', 'debit_orders.manage',
    'debit_orders.submit', 'ledger.view', 'ledger.*', 'payments.view',
    'payments.manage', 'payments.bank_auth_review', 'payments.bank_auth_submit', 'payments.bank_auth_status',
    'payments.*', 'collections.*', 'collections.view', 'collections.manage',
    'collections.policy', 'collections.export', 'identity.review', 'access.view',
    'access.manage', 'access.suspend', 'access.restore', 'facility.*',
    'inventory.view', 'inventory.*', 'merchandise.pos', 'daily_close.*', 'facility_map.view',
    'reports.view', 'reports.financial', 'reports.sales', 'reports.collections',
    'reports.export', 'reports.schedule', 'communications.view'
  ];
BEGIN
  SELECT "id" INTO organisation_id FROM "Organisation" WHERE "slug" = 'stor24';
  IF NOT FOUND THEN RETURN; END IF;

  SELECT "id" INTO manager_role_id FROM "Role"
    WHERE "organisationId" = organisation_id AND "name" = 'Facility manager' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  IF EXISTS (SELECT 1 FROM "RoleAssignment" WHERE "roleId" = manager_role_id AND "facilityId" IS NULL) THEN
    RAISE EXCEPTION 'Facility manager has unscoped assignments';
  END IF;

  SELECT "id" INTO midpoint_id FROM "Facility"
    WHERE "organisationId" = organisation_id AND "name" = 'Store 1 - Midpoint' AND "active";

  FOR staff IN
    SELECT "id", "active" FROM "User"
    WHERE "organisationId" = organisation_id AND lower("email") IN ('katlego@stor24.co.za', 'zaid@storesmart.co.za')
    ORDER BY "id" FOR UPDATE
  LOOP
    IF NOT staff."active" OR midpoint_id IS NULL
      OR (SELECT count(*) FROM "RoleAssignment" WHERE "userId" = staff."id") <> 1
      OR NOT EXISTS (
        SELECT 1 FROM "RoleAssignment" a JOIN "Role" r ON r."id" = a."roleId"
        WHERE a."userId" = staff."id" AND a."facilityId" = midpoint_id
          AND r."organisationId" = organisation_id AND r."name" = 'Custom access · ' || staff."id"
          AND r."permissions" @> manager_permissions AND r."permissions" <@ manager_permissions
      )
    THEN RAISE EXCEPTION 'A named manager differs from the reviewed Midpoint access'; END IF;
    staff_ids := array_append(staff_ids, staff."id");
  END LOOP;

  IF cardinality(staff_ids) = 1 THEN
    RAISE EXCEPTION 'Only one of the two reviewed Midpoint managers was found';
  END IF;

  UPDATE "Role" SET "permissions" = manager_permissions, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = manager_role_id AND NOT ("permissions" @> manager_permissions AND "permissions" <@ manager_permissions);
  IF FOUND THEN
    UPDATE "User" SET "sessionVersion" = "sessionVersion" + 1, "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" IN (SELECT "userId" FROM "RoleAssignment" WHERE "roleId" = manager_role_id);
  END IF;

  INSERT INTO "AuditEvent" ("id", "organisationId", "facilityId", "action", "entityType", "entityId", "before", "after")
    SELECT 'facility-manager-benchmark-' || a."userId", organisation_id, midpoint_id, 'user.role.migrated', 'User', a."userId",
      jsonb_build_object('role', 'Custom access'), jsonb_build_object('role', 'Facility manager', 'permissions', manager_permissions)
    FROM "RoleAssignment" a WHERE a."userId" = ANY(staff_ids);

  UPDATE "RoleAssignment" SET "roleId" = manager_role_id WHERE "userId" = ANY(staff_ids);
  UPDATE "User" SET "sessionVersion" = "sessionVersion" + 1, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = ANY(staff_ids);
END $$;
