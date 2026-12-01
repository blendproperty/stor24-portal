CREATE TABLE "MerchandisePosSale" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "operatorId" TEXT NOT NULL,
    "terminalReference" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "items" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MerchandisePosSale_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MerchandisePosSale_total_positive" CHECK ("total" > 0)
);

CREATE UNIQUE INDEX "MerchandisePosSale_facilityId_terminalReference_key" ON "MerchandisePosSale"("facilityId", "terminalReference");
CREATE INDEX "MerchandisePosSale_organisationId_facilityId_createdAt_idx" ON "MerchandisePosSale"("organisationId", "facilityId", "createdAt");

ALTER TABLE "MerchandisePosSale" ADD CONSTRAINT "MerchandisePosSale_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MerchandisePosSale" ADD CONSTRAINT "MerchandisePosSale_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MerchandisePosSale" ADD CONSTRAINT "MerchandisePosSale_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
