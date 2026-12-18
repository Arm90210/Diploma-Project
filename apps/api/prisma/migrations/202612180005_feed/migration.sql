-- Step 3b.5: opt-in sharing of likes for the activity feed (off by default), and an index for recent likes per person.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "shareLikes" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "Like_userId_createdAt_idx" ON "Like"("userId", "createdAt");

