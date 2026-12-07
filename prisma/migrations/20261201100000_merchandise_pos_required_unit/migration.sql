ALTER TABLE "MerchandisePosSale"
  ADD COLUMN "unitId" TEXT,
  ADD COLUMN "unitNumber" TEXT;

ALTER TABLE "MerchandisePosSale"
  ADD CONSTRAINT "MerchandisePosSale_unitId_fkey"
    FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- Existing receipts predate unit assignment. Enforce the rule for future writes.
  ADD CONSTRAINT "MerchandisePosSale_requires_unit"
    CHECK ("unitId" IS NOT NULL AND "unitNumber" IS NOT NULL AND btrim("unitNumber") <> '') NOT VALID;

CREATE INDEX "MerchandisePosSale_unitId_idx" ON "MerchandisePosSale"("unitId");
