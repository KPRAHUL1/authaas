-- AlterEnum
ALTER TYPE "ApplicationType" ADD VALUE 'API';

-- AlterTable
ALTER TABLE "applications" ADD COLUMN     "identifier" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "applications_identifier_key" ON "applications"("identifier");

