-- Step 6b.2: community suggestions. Only people who opt in contribute their listening taste and
-- memberships to community aggregates and friend counts; everyone may still receive suggestions.
ALTER TABLE "User" ADD COLUMN "discoverable" BOOLEAN NOT NULL DEFAULT false;
