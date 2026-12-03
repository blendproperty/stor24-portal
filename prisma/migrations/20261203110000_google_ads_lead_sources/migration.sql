-- Reclassify only the nine Midpoint enquiries whose intake notes identify the native Google Ads form.
WITH verified(id, submitted_on) AS (
  VALUES
    ('cmx6ypo7r001j01rw9zcwd3ak', '2026-12-01'),
    ('cmx6ypl1o001d01rw676bdr67', '2026-11-25'),
    ('cmx6ypgw1001701rwplsa0ndr', '2026-11-24'),
    ('cmx6ypdpk001101rwj7xzjiqc', '2026-11-20'),
    ('cmx6yp8as000v01rwhvjkm551', '2026-11-19'),
    ('cmx6yp4j1000p01rwx46qo7j0', '2026-11-17'),
    ('cmx6yp1cq000j01rwkujgp6b0', '2026-11-17'),
    ('cmx6yoy9j000d01rw5g4xxaz4', '2026-11-16'),
    ('cmx6yo3s2000701rwgj0ydy0', '2026-11-13')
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
    AND strpos(lead.notes, 'Original submission: ' || verified.submitted_on || '.') > 0
  RETURNING lead.id, lead."facilityId", facility."organisationId", verified.submitted_on
)
INSERT INTO "AuditEvent" (id, "organisationId", "facilityId", action, "entityType", "entityId", before, after)
SELECT gen_random_uuid()::text, "organisationId", "facilityId", 'lead.source.corrected', 'Lead', id,
  jsonb_build_object('source', 'Other'),
  jsonb_build_object('source', 'Google Ads form', 'originalSubmissionDate', submitted_on, 'evidence', 'native Google Ads form capture note')
FROM corrected;
