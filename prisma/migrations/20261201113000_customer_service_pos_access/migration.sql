UPDATE "Role" AS role
SET "permissions" = array_append(role."permissions", 'merchandise.pos'),
    "updatedAt" = CURRENT_TIMESTAMP
FROM "Organisation" AS organisation
WHERE role."organisationId" = organisation."id"
  AND organisation."slug" = 'stor24'
  AND role."name" = 'Customer service operator'
  AND NOT ('merchandise.pos' = ANY(role."permissions"));
