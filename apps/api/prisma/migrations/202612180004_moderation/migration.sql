-- Step 3b.4: community bans, content reports and who deleted a post or comment.

-- CreateEnum
CREATE TYPE "ReportReason" AS ENUM ('SPAM', 'HARASSMENT', 'HATE', 'OFF_TOPIC', 'OTHER');

-- CreateEnum
CREATE TYPE "ReportResolution" AS ENUM ('REMOVED', 'DISMISSED');

-- AlterTable
ALTER TABLE "CommunityPost" ADD COLUMN     "deletedById" UUID;

-- AlterTable
ALTER TABLE "PostComment" ADD COLUMN     "deletedById" UUID;

-- CreateTable
CREATE TABLE "CommunityBan" (
    "communityId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "bannedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommunityBan_pkey" PRIMARY KEY ("communityId","userId")
);

-- CreateTable
CREATE TABLE "ContentReport" (
    "id" UUID NOT NULL,
    "communityId" UUID NOT NULL,
    "reporterId" UUID NOT NULL,
    "postId" UUID,
    "commentId" UUID,
    "reason" "ReportReason" NOT NULL,
    "note" VARCHAR(300) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMPTZ(3),
    "resolvedById" UUID,
    "resolution" "ReportResolution",

    CONSTRAINT "ContentReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CommunityBan_userId_idx" ON "CommunityBan"("userId");

-- CreateIndex
CREATE INDEX "ContentReport_communityId_resolvedAt_createdAt_idx" ON "ContentReport"("communityId", "resolvedAt", "createdAt");

-- CreateIndex
CREATE INDEX "ContentReport_reporterId_createdAt_idx" ON "ContentReport"("reporterId", "createdAt");

-- CreateIndex
CREATE INDEX "ContentReport_postId_idx" ON "ContentReport"("postId");

-- CreateIndex
CREATE INDEX "ContentReport_commentId_idx" ON "ContentReport"("commentId");

-- AddForeignKey
ALTER TABLE "CommunityPost" ADD CONSTRAINT "CommunityPost_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostComment" ADD CONSTRAINT "PostComment_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunityBan" ADD CONSTRAINT "CommunityBan_communityId_fkey" FOREIGN KEY ("communityId") REFERENCES "Community"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunityBan" ADD CONSTRAINT "CommunityBan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunityBan" ADD CONSTRAINT "CommunityBan_bannedById_fkey" FOREIGN KEY ("bannedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentReport" ADD CONSTRAINT "ContentReport_communityId_fkey" FOREIGN KEY ("communityId") REFERENCES "Community"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentReport" ADD CONSTRAINT "ContentReport_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentReport" ADD CONSTRAINT "ContentReport_postId_fkey" FOREIGN KEY ("postId") REFERENCES "CommunityPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentReport" ADD CONSTRAINT "ContentReport_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "PostComment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentReport" ADD CONSTRAINT "ContentReport_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Rules the API also enforces, kept here as defense in depth.
-- Only deleted rows name who deleted them.
ALTER TABLE "CommunityPost" ADD CONSTRAINT "CommunityPost_deleted_by_state" CHECK ("deletedById" IS NULL OR "deletedAt" IS NOT NULL);
ALTER TABLE "PostComment" ADD CONSTRAINT "PostComment_deleted_by_state" CHECK ("deletedById" IS NULL OR "deletedAt" IS NOT NULL);
-- Nobody bans themselves.
ALTER TABLE "CommunityBan" ADD CONSTRAINT "CommunityBan_not_self" CHECK ("bannedById" IS NULL OR "bannedById" <> "userId");
-- A report names exactly one post or comment; it is open, or resolved with a time and an outcome.
ALTER TABLE "ContentReport" ADD CONSTRAINT "ContentReport_one_target" CHECK (("postId" IS NULL) <> ("commentId" IS NULL));
ALTER TABLE "ContentReport" ADD CONSTRAINT "ContentReport_resolution_state" CHECK (("resolvedAt" IS NULL) = ("resolution" IS NULL) AND ("resolvedById" IS NULL OR "resolvedAt" IS NOT NULL) AND ("resolvedAt" IS NULL OR "resolvedAt" >= "createdAt"));
-- One open report per person and target.
CREATE UNIQUE INDEX "ContentReport_one_open_post" ON "ContentReport"("reporterId", "postId") WHERE "resolvedAt" IS NULL AND "postId" IS NOT NULL;
CREATE UNIQUE INDEX "ContentReport_one_open_comment" ON "ContentReport"("reporterId", "commentId") WHERE "resolvedAt" IS NULL AND "commentId" IS NOT NULL;
