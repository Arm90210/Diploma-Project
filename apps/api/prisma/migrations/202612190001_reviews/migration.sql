-- Step 3.4: track ratings and reviews. One per person and track; private by default.

-- CreateTable
CREATE TABLE "Review" (
    "userId" UUID NOT NULL,
    "trackId" UUID NOT NULL,
    "rating" SMALLINT NOT NULL,
    "body" VARCHAR(1000) NOT NULL DEFAULT '',
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Review_pkey" PRIMARY KEY ("userId","trackId")
);

-- CreateIndex
CREATE INDEX "Review_trackId_isPublic_createdAt_idx" ON "Review"("trackId", "isPublic", "createdAt");

-- CreateIndex
CREATE INDEX "Review_userId_createdAt_idx" ON "Review"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Prisma does not represent CHECK constraints in its schema DSL.
ALTER TABLE "Review" ADD CONSTRAINT "Review_rating_range" CHECK ("rating" BETWEEN 1 AND 5);
