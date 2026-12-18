-- Step 3b.2: public communities, current membership with roles, membership history.

-- CreateEnum
CREATE TYPE "CommunityType" AS ENUM ('USER', 'ARTIST', 'GENRE');

-- CreateEnum
CREATE TYPE "CommunityRole" AS ENUM ('OWNER', 'MODERATOR', 'MEMBER');

-- CreateTable
CREATE TABLE "Community" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(60) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "description" VARCHAR(500) NOT NULL DEFAULT '',
    "type" "CommunityType" NOT NULL,
    "artistId" UUID,
    "genreId" UUID,
    "ownerId" UUID NOT NULL,
    "dataOrigin" "DataOrigin" NOT NULL DEFAULT 'REAL',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Community_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommunityMember" (
    "communityId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "CommunityRole" NOT NULL DEFAULT 'MEMBER',
    "joinedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommunityMember_pkey" PRIMARY KEY ("communityId","userId")
);

-- CreateTable
CREATE TABLE "MembershipPeriod" (
    "id" UUID NOT NULL,
    "communityId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "joinedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftAt" TIMESTAMPTZ(3),

    CONSTRAINT "MembershipPeriod_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Community_slug_key" ON "Community"("slug");

-- CreateIndex
CREATE INDEX "Community_ownerId_idx" ON "Community"("ownerId");

-- CreateIndex
CREATE INDEX "Community_type_createdAt_idx" ON "Community"("type", "createdAt");

-- CreateIndex
CREATE INDEX "CommunityMember_userId_idx" ON "CommunityMember"("userId");

-- CreateIndex
CREATE INDEX "MembershipPeriod_communityId_joinedAt_idx" ON "MembershipPeriod"("communityId", "joinedAt");

-- CreateIndex
CREATE INDEX "MembershipPeriod_userId_idx" ON "MembershipPeriod"("userId");

-- AddForeignKey
ALTER TABLE "Community" ADD CONSTRAINT "Community_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Community" ADD CONSTRAINT "Community_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "Artist"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Community" ADD CONSTRAINT "Community_genreId_fkey" FOREIGN KEY ("genreId") REFERENCES "Genre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunityMember" ADD CONSTRAINT "CommunityMember_communityId_fkey" FOREIGN KEY ("communityId") REFERENCES "Community"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunityMember" ADD CONSTRAINT "CommunityMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MembershipPeriod" ADD CONSTRAINT "MembershipPeriod_communityId_fkey" FOREIGN KEY ("communityId") REFERENCES "Community"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MembershipPeriod" ADD CONSTRAINT "MembershipPeriod_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rules the API also enforces, kept here as defense in depth.
ALTER TABLE "Community" ADD CONSTRAINT "Community_slug_format" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("slug") BETWEEN 3 AND 60);
ALTER TABLE "Community" ADD CONSTRAINT "Community_name_not_blank" CHECK (btrim("name") <> '');
ALTER TABLE "Community" ADD CONSTRAINT "Community_type_target" CHECK (
    ("type" = 'USER' AND "artistId" IS NULL AND "genreId" IS NULL)
    OR ("type" = 'ARTIST' AND "artistId" IS NOT NULL AND "genreId" IS NULL)
    OR ("type" = 'GENRE' AND "genreId" IS NOT NULL AND "artistId" IS NULL)
);
-- At most one owner member per community.
CREATE UNIQUE INDEX "CommunityMember_one_owner" ON "CommunityMember"("communityId") WHERE "role" = 'OWNER';
-- At most one open membership period per user and community; periods never end before they start.
CREATE UNIQUE INDEX "MembershipPeriod_one_open" ON "MembershipPeriod"("communityId", "userId") WHERE "leftAt" IS NULL;
ALTER TABLE "MembershipPeriod" ADD CONSTRAINT "MembershipPeriod_order" CHECK ("leftAt" IS NULL OR "leftAt" >= "joinedAt");
