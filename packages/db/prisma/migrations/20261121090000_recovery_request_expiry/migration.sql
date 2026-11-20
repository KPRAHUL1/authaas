-- AlterTable (generated NOT NULL column, split so existing rows are backfilled first)
ALTER TABLE "recovery_requests" ADD COLUMN     "expiresAt" TIMESTAMP(3);
UPDATE "recovery_requests" SET "expiresAt" = "availableAt" + INTERVAL '24 hours';
ALTER TABLE "recovery_requests" ALTER COLUMN "expiresAt" SET NOT NULL;

-- Close requests that were already past their window, so the index below can be created.
UPDATE "recovery_requests" SET "cancelledAt" = CURRENT_TIMESTAMP, "cancelReason" = 'expired'
WHERE "completedAt" IS NULL AND "cancelledAt" IS NULL AND "expiresAt" <= CURRENT_TIMESTAMP;
UPDATE "recovery_requests" r SET "cancelledAt" = CURRENT_TIMESTAMP, "cancelReason" = 'expired'
WHERE "completedAt" IS NULL AND "cancelledAt" IS NULL AND EXISTS (
  SELECT 1 FROM "recovery_requests" n
  WHERE n."userId" = r."userId" AND n."completedAt" IS NULL AND n."cancelledAt" IS NULL
    AND n."createdAt" > r."createdAt"
);

-- CreateIndex (raw SQL: Prisma has no partial indexes). One open request per user.
CREATE UNIQUE INDEX "recovery_requests_open_userId_key" ON "recovery_requests"("userId")
WHERE "completedAt" IS NULL AND "cancelledAt" IS NULL;
