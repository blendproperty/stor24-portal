INSERT INTO "Role" ("id", "organisationId", "name", "permissions", "updatedAt")
SELECT 'midpoint-financial-reporting-' || md5("organisationId"), "organisationId", 'Midpoint financial reporting',
  ARRAY['reports.financial', 'reports.export', 'collections.view']::text[], CURRENT_TIMESTAMP
FROM "Facility"
WHERE "name" = 'Store 1 - Midpoint' AND "active"
GROUP BY "organisationId"
ON CONFLICT ("organisationId", "name") DO NOTHING;
