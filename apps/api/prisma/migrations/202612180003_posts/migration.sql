-- Step 3b.3: track-linked community posts, one level of replies, one reaction per person and post.

-- CreateEnum
CREATE TYPE "ReactionType" AS ENUM ('LIKE', 'LOVE', 'FIRE', 'WOW');

-- CreateTable
CREATE TABLE "CommunityPost" (
    "id" UUID NOT NULL,
    "communityId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "trackId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "editedAt" TIMESTAMPTZ(3),
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "CommunityPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PostComment" (
    "id" UUID NOT NULL,
    "postId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "parentId" UUID,
    "body" VARCHAR(1000) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "editedAt" TIMESTAMPTZ(3),
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PostComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PostReaction" (
    "postId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "type" "ReactionType" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PostReaction_pkey" PRIMARY KEY ("postId","userId")
);

-- CreateIndex
CREATE INDEX "CommunityPost_communityId_createdAt_idx" ON "CommunityPost"("communityId", "createdAt");

-- CreateIndex
CREATE INDEX "CommunityPost_authorId_idx" ON "CommunityPost"("authorId");

-- CreateIndex
CREATE INDEX "CommunityPost_trackId_idx" ON "CommunityPost"("trackId");

-- CreateIndex
CREATE INDEX "PostComment_postId_createdAt_idx" ON "PostComment"("postId", "createdAt");

-- CreateIndex
CREATE INDEX "PostComment_authorId_idx" ON "PostComment"("authorId");

-- CreateIndex
CREATE INDEX "PostComment_parentId_idx" ON "PostComment"("parentId");

-- CreateIndex
CREATE INDEX "PostReaction_userId_idx" ON "PostReaction"("userId");

-- AddForeignKey
ALTER TABLE "CommunityPost" ADD CONSTRAINT "CommunityPost_communityId_fkey" FOREIGN KEY ("communityId") REFERENCES "Community"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunityPost" ADD CONSTRAINT "CommunityPost_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunityPost" ADD CONSTRAINT "CommunityPost_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostComment" ADD CONSTRAINT "PostComment_postId_fkey" FOREIGN KEY ("postId") REFERENCES "CommunityPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostComment" ADD CONSTRAINT "PostComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostComment" ADD CONSTRAINT "PostComment_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "PostComment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostReaction" ADD CONSTRAINT "PostReaction_postId_fkey" FOREIGN KEY ("postId") REFERENCES "CommunityPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostReaction" ADD CONSTRAINT "PostReaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Rules the API also enforces, kept here as defense in depth.
-- Live rows have non-blank text; deleted rows keep no text.
ALTER TABLE "CommunityPost" ADD CONSTRAINT "CommunityPost_body_state" CHECK (("deletedAt" IS NULL AND btrim("body") <> '') OR ("deletedAt" IS NOT NULL AND "body" = '' AND "trackId" IS NULL));
ALTER TABLE "PostComment" ADD CONSTRAINT "PostComment_body_state" CHECK (("deletedAt" IS NULL AND btrim("body") <> '') OR ("deletedAt" IS NOT NULL AND "body" = ''));
ALTER TABLE "CommunityPost" ADD CONSTRAINT "CommunityPost_time_order" CHECK (("editedAt" IS NULL OR "editedAt" >= "createdAt") AND ("deletedAt" IS NULL OR "deletedAt" >= "createdAt"));
ALTER TABLE "PostComment" ADD CONSTRAINT "PostComment_time_order" CHECK (("editedAt" IS NULL OR "editedAt" >= "createdAt") AND ("deletedAt" IS NULL OR "deletedAt" >= "createdAt"));
ALTER TABLE "PostComment" ADD CONSTRAINT "PostComment_not_own_parent" CHECK ("parentId" IS NULL OR "parentId" <> "id");

-- A reply belongs to its parent's post, and replies are one level deep:
-- the parent must be a top-level comment, and a comment with replies cannot become a reply.
CREATE FUNCTION "PostComment_check_parent"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."parentId" IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM "PostComment" p WHERE p."id" = NEW."parentId" AND p."postId" = NEW."postId" AND p."parentId" IS NULL) THEN
            RAISE EXCEPTION 'A reply must answer a top-level comment on the same post' USING ERRCODE = 'check_violation';
        END IF;
        IF EXISTS (SELECT 1 FROM "PostComment" c WHERE c."parentId" = NEW."id") THEN
            RAISE EXCEPTION 'A comment with replies cannot become a reply' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW."postId" <> OLD."postId" THEN
        RAISE EXCEPTION 'A comment cannot move to another post' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "PostComment_check_parent" BEFORE INSERT OR UPDATE OF "parentId", "postId" ON "PostComment" FOR EACH ROW EXECUTE FUNCTION "PostComment_check_parent"();
