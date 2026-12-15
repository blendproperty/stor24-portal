BEGIN;
SET LOCAL lock_timeout = '3s';
CREATE TABLE "AcademyMember" (
  "organisationId" TEXT NOT NULL REFERENCES "Organisation"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "manager" BOOLEAN NOT NULL DEFAULT false,
  "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("organisationId","userId")
);
CREATE TABLE "AcademyProgress" (
  "id" TEXT PRIMARY KEY,
  "organisationId" TEXT NOT NULL REFERENCES "Organisation"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "version" TEXT NOT NULL,
  "course" TEXT NOT NULL,
  "section" TEXT NOT NULL,
  "evidence" JSONB NOT NULL DEFAULT '{}',
  "lastPath" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "issuedAt" TIMESTAMP(3),
  "recipient" TEXT,
  UNIQUE ("organisationId","userId","version","course","section")
);
CREATE INDEX "AcademyProgress_organisationId_version_userId_idx" ON "AcademyProgress"("organisationId","version","userId");

CREATE FUNCTION public."stor24_staff_ref_academymember"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public."DeletedStaffIdentity" deleted
    WHERE position(deleted."id" IN concat_ws(' ', NEW."userId")) > 0
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'A deleted staff identity cannot be added to business records.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "staff_ref_fence" BEFORE INSERT OR UPDATE OF "userId" ON public."AcademyMember" FOR EACH STATEMENT EXECUTE FUNCTION public.stor24_staff_reference_statement();
CREATE TRIGGER "staff_ref_check" BEFORE INSERT OR UPDATE OF "userId" ON public."AcademyMember" FOR EACH ROW EXECUTE FUNCTION public."stor24_staff_ref_academymember"();
REVOKE ALL ON FUNCTION public."stor24_staff_ref_academymember"() FROM PUBLIC;

CREATE FUNCTION public."stor24_staff_ref_academyprogress"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public."DeletedStaffIdentity" deleted
    WHERE position(deleted."id" IN concat_ws(' ', NEW."userId", NEW."evidence"::text)) > 0
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'A deleted staff identity cannot be added to business records.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "staff_ref_fence" BEFORE INSERT OR UPDATE OF "userId", "evidence" ON public."AcademyProgress" FOR EACH STATEMENT EXECUTE FUNCTION public.stor24_staff_reference_statement();
CREATE TRIGGER "staff_ref_check" BEFORE INSERT OR UPDATE OF "userId", "evidence" ON public."AcademyProgress" FOR EACH ROW EXECUTE FUNCTION public."stor24_staff_ref_academyprogress"();
REVOKE ALL ON FUNCTION public."stor24_staff_ref_academyprogress"() FROM PUBLIC;
COMMIT;
