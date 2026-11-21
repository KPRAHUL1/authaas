-- AlterTable
ALTER TABLE "organization_users" ADD COLUMN     "blockedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "session_activity" (
    "sessionUid" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "userAgent" TEXT,
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_activity_pkey" PRIMARY KEY ("sessionUid")
);

-- CreateIndex
CREATE INDEX "session_activity_userId_idx" ON "session_activity"("userId");

-- AddForeignKey
ALTER TABLE "session_activity" ADD CONSTRAINT "session_activity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

