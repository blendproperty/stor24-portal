-- Repair the three residual verified sources. Two capture notes include the original time.
WITH verified(id, submitted_on, submission_label) AS (
  VALUES
    ('cmx6yp4j1000p01rwx46qo7j0', '2026-11-17', '2026-11-17 18:40'),
    ('cmx6yp1cq000j01rwkujgp6b0', '2026-11-17', '2026-11-17 12:48'),
    ('cmx6yo3s2000701rwgj0oydy0', '2026-11-13', '2026-11-13')
),
corrected AS (
  UPDATE "Lead" AS lead
  SET "source" = 'Google Ads form', "updatedAt" = CURRENT_TIMESTAMP
  FROM verified, "Facility" AS facility
  WHERE lead.id = verified.id
    AND lead."facilityId" = facility.id
    AND facility."publicSlug" = 'midpoint'
    AND facility.name = 'Store 1 - Midpoint'
    AND lead.source = 'Other'
    AND lead."createdAt" >= TIMESTAMP '2026-12-02 22:00:00'
    AND lead."createdAt" < TIMESTAMP '2026-12-03 22:00:00'
    AND strpos(lead.notes, 'Other source: Google Ads lead form') > 0
    AND strpos(lead.notes, 'Google Ads native form: Find Room for Your Business.') > 0
    AND strpos(lead.notes, 'Original submission: ' || verified.submission_label || '.') > 0
  RETURNING lead.id, lead."facilityId", facility."organisationId", verified.submitted_on
)
INSERT INTO "AuditEvent" (id, "organisationId", "facilityId", action, "entityType", "entityId", before, after)
SELECT gen_random_uuid()::text, "organisationId", "facilityId", 'lead.source.corrected', 'Lead', id,
  jsonb_build_object('source', 'Other'),
  jsonb_build_object('source', 'Google Ads form', 'originalSubmissionDate', submitted_on, 'evidence', 'native Google Ads form capture note')
FROM corrected;
