-- Step 2b.1: uploaded tracks. File details and the rights declaration time are stored for uploads
-- only; the bundled demo studies keep NULL. One uploader cannot store the same audio file twice.

-- AlterTable
ALTER TABLE "Track" ADD COLUMN     "audioBytes" INTEGER,
ADD COLUMN     "audioFormat" VARCHAR(8),
ADD COLUMN     "audioSha256" CHAR(64),
ADD COLUMN     "coverFormat" VARCHAR(8),
ADD COLUMN     "rightsDeclaredAt" TIMESTAMPTZ(3);

-- CreateIndex
CREATE UNIQUE INDEX "Track_uploaderId_audioSha256_key" ON "Track"("uploaderId", "audioSha256");

-- Prisma does not represent CHECK constraints in its schema DSL.
-- An uploaded track always has its file details and a rights declaration. COALESCE turns a NULL
-- detail into a failed check (a CHECK that evaluates to NULL would otherwise pass).
ALTER TABLE "Track" ADD CONSTRAINT "Track_upload_details" CHECK (
  "uploaderId" IS NULL OR COALESCE(
    "audioFormat" IN ('wav', 'mp3', 'flac') AND "audioBytes" > 0 AND "audioSha256" ~ '^[0-9a-f]{64}$'
    AND ("coverFormat" IS NULL OR "coverFormat" IN ('png', 'jpeg', 'webp')) AND "rightsDeclaredAt" IS NOT NULL,
    false
  )
);
