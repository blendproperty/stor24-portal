BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "Reservation" ADD COLUMN "staffUseException" JSONB;

CREATE OR REPLACE FUNCTION public."stor24_staff_ref_reservation"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public."DeletedStaffIdentity" deleted
    WHERE position(deleted."id" IN concat_ws(' ', NEW."businessDetails"::text, NEW."initialRentSnapshot"::text, NEW."rentalPlan"::text, NEW."staffUseException"::text)) > 0
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'A deleted staff identity cannot be added to business records.';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER "staff_ref_fence" ON public."Reservation";
DROP TRIGGER "staff_ref_check" ON public."Reservation";
CREATE TRIGGER "staff_ref_fence" BEFORE INSERT OR UPDATE OF "businessDetails", "initialRentSnapshot", "rentalPlan", "staffUseException" ON public."Reservation" FOR EACH STATEMENT EXECUTE FUNCTION public.stor24_staff_reference_statement();
CREATE TRIGGER "staff_ref_check" BEFORE INSERT OR UPDATE OF "businessDetails", "initialRentSnapshot", "rentalPlan", "staffUseException" ON public."Reservation" FOR EACH ROW EXECUTE FUNCTION public."stor24_staff_ref_reservation"();

COMMIT;
