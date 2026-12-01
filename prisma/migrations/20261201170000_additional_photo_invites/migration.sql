ALTER TABLE "AdditionalAccessPerson" ADD COLUMN "photoFromInvite" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AdditionalPhotoHandoff" ALTER COLUMN "issuedById" DROP NOT NULL;
